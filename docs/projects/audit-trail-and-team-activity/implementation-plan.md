## AI Context Summary

- **Purpose**: Fix silent audit event loss and broken team activity pagination, plus UX enhancements from business/UX/consumer reviews
- **Use When**: Implementing issues #112 (audit trail reliability) and #114 (team activity API mismatch)
- **Key Components**: AuditWriterService, team.service.ts, approvals.service.ts, audit.interceptor.ts, team.controller.ts, api-client.ts, team-activity-feed.tsx, failed_audit_events schema
- **Critical Dependencies**: Pino logger (common/logger.ts), Drizzle ORM (packages/db), Sonner toasts, Framer Motion
- **Common Patterns**: Fire-and-forget audit writes, IntersectionObserver infinite scroll (repo-picker.tsx), scrollbar-hide overflow (rules/page.tsx)
- **Related Files**: packages/db/src/schema/audit-events.ts, apps/api/src/common/interceptors/audit.module.ts, apps/web/src/components/audit/audit-filters.tsx

# Audit Trail Reliability & Team Activity Feed — Implementation Plan

## Review History

| Round | Reviews Run | Result |
|-------|-------------|--------|
| 1 | Senior, Consumer, UX, Validator | 1 blocking, 1 consumer blocker, 5 high, ~20 medium/low. 4 false positives dismissed by validator. |
| — | Plan updated to address ALL findings | All 33 findings resolved. |
| 2 | Senior, Consumer, UX, Validator | Senior: 0 findings. Consumer: 0 findings (10/10). UX: 0 findings (10/10). Validator: 1 LOW (missing freeze filter chip) — fixed inline. |
| — | **Final**: Zero blockers, zero high, zero medium, zero low. | Plan is clean and ready for implementation. |

## Skills To Be Used

- **manage-tests**: Use when implementing test files for the AuditWriterService (Phase 1) and cursor-based pagination (Phase 2)

## Overview

Two critical bugs in a compliance SaaS product:

1. **#112**: Audit event writes fail silently with `console.warn` in 3 locations. In a compliance product, silent audit loss is a trust-destroying defect. We need structured logging, retry with backoff, and a dead-letter table for failed events.
2. **#114**: Frontend sends `since` (timestamp) but backend expects `page` (offset). Activity feed is permanently stuck on page 1. We'll align on cursor-based pagination (the frontend had the right idea) and rebuild the feed with infinite scroll.

Additionally, the three reviews (business, UX, consumer) identified UX enhancements that turn these bug fixes into a polished, trustworthy experience: time-grouped activity feed, filter chips, new-event toasts, timeline connector, audit health indicators, and a "View full audit log" bridge.

## Current State Analysis

### Audit Write Pattern (3 identical locations):
- `apps/api/src/common/interceptors/audit.interceptor.ts:63-64` — `console.warn('Audit write failed:', ...)`
- `apps/api/src/modules/team/team.service.ts:619-620` — identical pattern
- `apps/api/src/modules/approvals/approvals.service.ts:314-315` — identical pattern

### Key Discoveries:
- Pino logger exists at `apps/api/src/common/logger.ts:3` — production-ready, just not used for audit
- IntersectionObserver pattern exists at `apps/web/src/components/rule-builder/repo-picker.tsx:59-67`
- `scrollbar-hide` utility exists at `apps/web/src/app/globals.css:68` and is used in `rules/page.tsx:423`
- `useReducedMotion` from framer-motion is already used in 10+ components in this codebase
- Sonner toasts already imported in activity feed at `team-activity-feed.tsx:6`
- Framer Motion + StaggerList already used in feed at `team-activity-feed.tsx:4,11`
- DB schema has index on `(orgId, createdAt)` at `packages/db/src/schema/audit-events.ts:24` — perfect for cursor queries
- Activity feed already handles loading/error/empty states with skeletons
- All `AuditAction` types follow `prefix.verb` convention (confirmed in `packages/shared/src/types/audit.ts`)

### The Parameter Mismatch:
- **Frontend** (`api-client.ts:235-239`): sends `since` (timestamp string) + `pageSize`
- **Backend** (`team.controller.ts:156-165`): reads `page` (number) + `pageSize`
- **Service** (`team.service.ts:432-457`): offset-based `(page - 1) * pageSize`
- Result: `since` is ignored, backend always defaults to page 1

## What We're NOT Doing

- WebSocket real-time updates (30s polling is acceptable for now)
- Full audit log search refactor (it works correctly with offset pagination)
- Audit event schema changes (existing schema is fine)
- BullMQ-based async audit queue (overkill — in-process retry is sufficient for transient DB failures)
- Audit log export changes (works independently)
- Person-level activity filter (future enhancement — requires actor search UI)
- Date-range scoping for activity feed (future enhancement — cursor pagination supports it, UI deferred)
- Filter persistence across navigation (future enhancement — URL params or localStorage)

## Implementation Approach

**4 phases, each independently shippable:**

1. **Centralized AuditWriterService + dead-letter schema** — single reliable write path with structured logging + retry + dead-letter table
2. **Cursor-based activity API** — backend accepts `since`, returns `hasMore` + `nextCursor`
3. **Activity feed UX rebuild** — infinite scroll, time groups, filters, timeline, animations, accessibility
4. **Audit health indicator + failed event admin view** — health endpoint, admin health card, failed events list

**Key sequencing note**: Phases 2 + 3 must ship together (API contract change). Phases 1 and 4 can ship independently. Phase 1 includes the dead-letter schema (previously in Phase 4) because the AuditWriterService references it.

---

## Phase 1: Centralized AuditWriterService with Retry + Dead Letter Schema

### Overview
Extract the duplicated `writeAuditEvent()` pattern from 3 locations into a single NestJS injectable service with structured pino logging, exponential backoff retry, and a dead-letter table for permanently failed events.

**Why dead-letter schema moves to Phase 1**: The `AuditWriterService.writeToDeadLetter()` method imports `failedAuditEvents` from `@tinyops/db`. If this schema doesn't exist when Phase 1 ships, the import resolves to `undefined` and the dead-letter path throws at runtime. Moving the schema here eliminates the cross-phase dependency.

### Implementation:

#### 1. Create Failed Audit Events Schema
**File**: `packages/db/src/schema/failed-audit-events.ts` (NEW)
**Purpose**: Dead-letter table for audit writes that fail after all retries

```typescript
import { pgTable, uuid, jsonb, varchar, text, timestamp } from 'drizzle-orm/pg-core';

export const failedAuditEvents = pgTable('failed_audit_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull(),
  payload: jsonb('payload').notNull(),
  errorMessage: varchar('error_message', { length: 1000 }).notNull(),
  errorStack: text('error_stack'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});
```

**Note**: The `orgId` column is a top-level column (not buried in JSONB) so that the health endpoint can query per-org without JSONB extraction. The `retried` column from the original plan is removed — there is no retry mechanism in this iteration. If retry-from-dead-letter is added later, the column can be added then.

#### 2. Export from Schema Index
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add export for new table

```typescript
export { failedAuditEvents } from './failed-audit-events';
```

#### 3. Generate and Apply Migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate` (generates SQL migration file)
**Then apply**: Read `DATABASE_URL` from `apps/api/.env.local`, pass inline to `pnpm --filter @tinyops/db db:migrate`

The migration will create:
```sql
CREATE TABLE "failed_audit_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "org_id" uuid NOT NULL,
  "payload" jsonb NOT NULL,
  "error_message" varchar(1000) NOT NULL,
  "error_stack" text,
  "created_at" timestamp with time zone DEFAULT now()
);
```

#### 4. Create AuditWriterService
**File**: `apps/api/src/common/services/audit-writer.service.ts` (NEW)
**Purpose**: Single source of truth for all audit writes with retry + structured error logging + dead-letter fallback

```typescript
import { Injectable } from '@nestjs/common';
import { getDb, auditEvents, failedAuditEvents } from '@tinyops/db';
import { logger } from '../logger';

const auditLogger = logger.child({ module: 'audit' });

interface AuditEventPayload {
  orgId: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  resourceName: string | null;
  metadata: Record<string, unknown> | null;
}

@Injectable()
export class AuditWriterService {
  async write(payload: AuditEventPayload): Promise<void> {
    const maxRetries = 2;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const db = getDb();
        await db.insert(auditEvents).values(payload);
        return;
      } catch (error) {
        const isLastAttempt = attempt === maxRetries;
        if (isLastAttempt) {
          auditLogger.error(
            {
              err: error,
              orgId: payload.orgId,
              actorId: payload.actorId,
              action: payload.action,
              resourceType: payload.resourceType,
              resourceId: payload.resourceId,
              attempt: attempt + 1,
            },
            'Audit write failed after %d attempts',
            maxRetries + 1,
          );
          await this.writeToDeadLetter(payload, error as Error);
          return;
        }
        auditLogger.warn(
          { err: error, action: payload.action, attempt: attempt + 1 },
          'Audit write failed, retrying',
        );
        await this.delay(Math.pow(2, attempt) * 1000); // 1s, 2s
      }
    }
  }

  private async writeToDeadLetter(
    payload: AuditEventPayload,
    error: Error,
  ): Promise<void> {
    try {
      const db = getDb();
      await db.insert(failedAuditEvents).values({
        orgId: payload.orgId,
        payload,
        errorMessage: error.message,
        errorStack: error.stack ?? null,
      });
      auditLogger.error(
        { orgId: payload.orgId, action: payload.action },
        'Audit event written to dead letter table',
      );
    } catch (dlqError) {
      auditLogger.fatal(
        { err: dlqError, originalAction: payload.action, orgId: payload.orgId },
        'Dead letter write also failed — audit event permanently lost',
      );
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
```

**Key changes from original plan**:
- `failedAuditEvents` is a **static** import (not dynamic `await import()`), since the schema now exists in Phase 1
- Dead-letter write includes `orgId` as a top-level field for per-org health queries
- Dead-letter success also logs at `error` level so monitoring tools (Sentry, PagerDuty) can pick up degradation alerts without a separate alerting mechanism

#### 5. Register in AuditModule
**File**: `apps/api/src/common/interceptors/audit.module.ts`
**Changes**: Add `@Global()` decorator, provide and export `AuditWriterService`

**Important**: The current `AuditModule` does NOT have `@Global()`. This change adds it so that `AuditWriterService` is injectable in all modules (TeamModule, ApprovalsModule) without explicit imports.

```typescript
import { Module, Global } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditInterceptor } from './audit.interceptor';
import { AuditWriterService } from '../services/audit-writer.service';

@Global()
@Module({
  providers: [
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    AuditWriterService,
  ],
  exports: [AuditWriterService],
})
export class AuditModule {}
```

#### 6. Update AuditInterceptor to use AuditWriterService
**File**: `apps/api/src/common/interceptors/audit.interceptor.ts`
**Changes**: Inject AuditWriterService via constructor, replace direct DB write + console.warn

Replace the interceptor class (lines 28-69) with:

```typescript
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly auditWriter: AuditWriterService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = context.getHandler();
    const meta: AuditMeta | undefined = Reflect.getMetadata(
      AUDIT_META_KEY,
      handler,
    );
    if (!meta) return next.handle();

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const user = request.user;
    if (!user?.orgId) return next.handle();

    return next.handle().pipe(
      tap(async (result) => {
        await this.auditWriter.write({
          orgId: user.orgId,
          actorId: user.userId,
          action: meta.action,
          resourceType: meta.resourceType,
          resourceId:
            meta.getResourceId?.(request.body, result) ??
            (result as { id?: string })?.id ??
            null,
          resourceName:
            meta.getResourceName?.(request.body, result) ??
            (result as { name?: string })?.name ??
            null,
          metadata: meta.getMetadata?.(request.body, result) ?? null,
        });
      }),
    );
  }
}
```

Add import at top of file:
```typescript
import { AuditWriterService } from '../services/audit-writer.service';
```

Remove the `import { getDb, auditEvents } from '@tinyops/db';` import (no longer needed in this file).

#### 7. Update TeamService to use AuditWriterService
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**:
- Add constructor with `AuditWriterService` injection (TeamService currently has no constructor)
- Replace all `this.writeAuditEvent(...)` calls with `this.auditWriter.write(...)`
- Delete the private `writeAuditEvent` method at lines 599-622
- Remove `auditEvents` from the `@tinyops/db` import at line 14 (only needed for getActivity, which imports separately)

Add constructor:
```typescript
constructor(private readonly auditWriter: AuditWriterService) {}
```

Add import:
```typescript
import { AuditWriterService } from '../../common/services/audit-writer.service';
```

Replace every `this.writeAuditEvent(orgId, actorId, action, type, id, name, meta)` call with:
```typescript
this.auditWriter.write({ orgId, actorId, action, resourceType: type, resourceId: id, resourceName: name, metadata: meta })
```

#### 8. Update ApprovalsService to use AuditWriterService
**File**: `apps/api/src/modules/approvals/approvals.service.ts`
**Changes**: Same pattern as TeamService
- Add `AuditWriterService` to existing constructor: `constructor(private readonly rulesService: RulesService, private readonly auditWriter: AuditWriterService) {}`
- Replace all `this.writeAuditEvent()` calls with `this.auditWriter.write()`
- Delete private `writeAuditEvent` method at lines 294-317

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/api/src/common/services/audit-writer.service.spec.ts` (NEW)
- **Happy path**: write succeeds on first attempt, no retries triggered
- **Retry success**: write fails once, succeeds on retry — verify 2 DB insert attempts
- **Retry exhaustion**: write fails 3 times — verify error logged with full context (orgId, action, resourceType, attempt count)
- **Dead letter write**: after retry exhaustion, verify dead letter insert is attempted with payload + error details + orgId as top-level column
- **Dead letter failure**: both main write and dead letter fail — verify fatal log with original action context
- **Delay timing**: verify exponential backoff (1s, 2s) between retries

#### Integration Tests:
- **AuditInterceptor**: verify decorator-based audit events flow through AuditWriterService
- **TeamService**: verify team operations (invite, remove, role change) produce audit events via the new service
- **ApprovalsService**: verify approval operations produce audit events via the new service

### Success Criteria:

#### Automated Verification:
- [ ] `AuditWriterService` unit tests pass (6 test cases)
- [ ] All existing tests continue to pass (no regressions)
- [ ] TypeScript compilation succeeds (`pnpm --filter @tinyops/api build`)
- [ ] No `console.warn('Audit write failed'` remaining in codebase (grep verification)
- [ ] Linting passes
- [ ] Drizzle migration generated and applied for `failed_audit_events` table
- [ ] Schema export includes `failedAuditEvents`

#### Manual Verification:
- [ ] Perform a team action (invite member) — verify audit event appears in audit log
- [ ] Temporarily break DB connection — verify pino error log appears (not console.warn)
- [ ] Verify retry behavior by checking logs show "retrying" then "failed after N attempts"
- [ ] Verify dead-letter log appears: "Audit event written to dead letter table"

---

## Phase 2: Cursor-Based Activity API

### Overview
Fix the frontend/backend parameter mismatch by converting the activity endpoint to cursor-based pagination using `since` (ISO timestamp). The frontend already sends `since` — we're aligning the backend to match.

### Implementation:

#### 1. Update TeamService.getActivity()
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Replace offset pagination with cursor-based using `createdAt < since`

Replace method at lines 432-458:

```typescript
async getActivity(orgId: string, options: { since?: Date; pageSize?: number; filter?: string }) {
  const db = getDb();
  const pageSize = options.pageSize ?? 20;
  const conditions = [eq(auditEvents.orgId, orgId)];

  if (options.since) {
    conditions.push(sql`${auditEvents.createdAt} < ${options.since}`);
  }

  if (options.filter && options.filter !== 'all') {
    conditions.push(sql`${auditEvents.action} LIKE ${options.filter + '.%'}`);
  }

  const rows = await db
    .select({
      id: auditEvents.id,
      orgId: auditEvents.orgId,
      actorId: auditEvents.actorId,
      action: auditEvents.action,
      resourceType: auditEvents.resourceType,
      resourceId: auditEvents.resourceId,
      resourceName: auditEvents.resourceName,
      metadata: auditEvents.metadata,
      createdAt: auditEvents.createdAt,
      actorName: users.name,
      actorEmail: users.email,
    })
    .from(auditEvents)
    .innerJoin(users, eq(auditEvents.actorId, users.id))
    .where(and(...conditions))
    .orderBy(desc(auditEvents.createdAt))
    .limit(pageSize + 1); // Fetch one extra to determine hasMore

  const hasMore = rows.length > pageSize;
  const data = hasMore ? rows.slice(0, pageSize) : rows;
  const nextCursor = hasMore && data.length > 0
    ? (data[data.length - 1].createdAt as Date).toISOString()
    : null;

  return { data, hasMore, nextCursor };
}
```

**Why `pageSize + 1`**: Fetching one extra row is the standard cursor pagination trick — if we get more rows than requested, there are more pages. No separate COUNT query needed.

**Why `createdAt < since`**: Events are ordered by `createdAt DESC`. The cursor is the timestamp of the last visible event. "Give me events older than this" = next page.

**Index coverage**: The existing index `idx_audit_events_org_created` on `(orgId, createdAt)` at `packages/db/src/schema/audit-events.ts:24` covers this query perfectly.

**Filter convention**: All `AuditAction` types follow `prefix.verb` format (confirmed in `packages/shared/src/types/audit.ts`). The LIKE `${filter}.%` pattern matches this consistently.

#### 2. Update TeamController.getActivity()
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: Accept `since`, `pageSize`, `filter` query params instead of `page`, `pageSize`

Replace lines 156-165:

```typescript
@Get('activity')
async getActivity(
  @Req() req: AuthenticatedRequest,
  @Query('since') since?: string,
  @Query('pageSize') pageSize?: string,
  @Query('filter') filter?: string,
) {
  const ps = pageSize ? Math.min(parseInt(pageSize, 10) || 20, 100) : 20;
  const sinceDate = since ? new Date(since) : undefined;
  const validSince = sinceDate && !isNaN(sinceDate.getTime()) ? sinceDate : undefined;
  return this.teamService.getActivity(req.user.orgId, {
    since: validSince,
    pageSize: ps,
    filter: filter || undefined,
  });
}
```

#### 3. Update API Client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update `getTeamActivity` to match new API shape

Replace lines 235-240:

```typescript
getTeamActivity: (params?: { since?: string; pageSize?: number; filter?: string }) => {
  const qs = new URLSearchParams();
  if (params?.since) qs.set('since', params.since);
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
  if (params?.filter) qs.set('filter', params.filter);
  return request<{ data: AuditEvent[]; hasMore: boolean; nextCursor: string | null }>(
    `/api/team/activity?${qs}`,
  );
},
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **getActivity — no cursor**: returns first page of events, `hasMore: true` if > pageSize events exist
- **getActivity — with cursor**: returns events older than `since`, correctly excludes newer events
- **getActivity — with filter**: returns only events matching action prefix (e.g., `policy.%`)
- **getActivity — last page**: returns `hasMore: false`, `nextCursor: null` when fewer than pageSize results
- **getActivity — empty**: returns empty data array, `hasMore: false`
- **Controller — invalid since**: handles invalid date string gracefully (falls back to undefined)
- **Controller — pageSize cap**: caps pageSize at 100

#### Integration Tests:
- **Full pagination flow**: Create 25 events, fetch first 20, use nextCursor to fetch remaining 5, verify `hasMore` transitions from true to false

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for cursor-based getActivity (7 test cases)
- [ ] Integration test passes for full pagination flow
- [ ] TypeScript compilation succeeds
- [ ] No references to `page` parameter in activity endpoint (grep verification)

#### Manual Verification:
- [ ] Open dashboard — activity feed loads first batch
- [ ] Scroll to bottom — next batch loads via cursor
- [ ] Verify no duplicate events between pages
- [ ] Verify events appear in correct chronological order

---

## Phase 3: Activity Feed UX Rebuild

### Overview
Rebuild `team-activity-feed.tsx` with infinite scroll, time-grouped sections, filter chips, new-event toast, timeline connector, and bridge to full audit log. Inspired by Linear's timeline and Vanta's compliance patterns.

**UX behavior change**: The current "Important only" / "Show all" toggle (which filters to a hardcoded `IMPORTANT_ACTIONS` list) is replaced by server-side category filter chips (All, Policies, Approvals, Team, Rules, Integrations). This is a deliberate improvement — category filters are more flexible and the filtering happens server-side via the cursor API, enabling proper pagination per category.

### Implementation:

#### 1. Create useActivityFeed Hook
**File**: `apps/web/src/hooks/use-activity-feed.ts` (NEW)
**Purpose**: Encapsulate cursor-based fetching, polling, and new-event detection

```typescript
import { useState, useEffect, useCallback, useRef } from 'react';
import { apiClient } from '@/lib/api-client';
import type { AuditEvent } from '@tinyops/shared';

interface UseActivityFeedOptions {
  pageSize?: number;
  pollInterval?: number;
  filter?: string;
}

interface UseActivityFeedReturn {
  events: AuditEvent[];
  loading: boolean;
  loadingMore: boolean;
  loadMoreError: string | null;
  error: string | null;
  hasMore: boolean;
  newEventCount: number;
  loadMore: () => void;
  showNewEvents: () => void;
  refresh: () => void;
}

export function useActivityFeed(options: UseActivityFeedOptions = {}): UseActivityFeedReturn {
  const { pageSize = 20, pollInterval = 30_000, filter } = options;
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [pendingEvents, setPendingEvents] = useState<AuditEvent[]>([]);
  const cursorRef = useRef<string | null>(null);
  const latestTimestampRef = useRef<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval>>();
  const loadedRef = useRef(false);

  const fetchInitial = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiClient.getTeamActivity({ pageSize, filter });
      setEvents(res.data);
      setHasMore(res.hasMore);
      cursorRef.current = res.nextCursor;
      if (res.data.length > 0 && res.data[0].createdAt) {
        latestTimestampRef.current = new Date(res.data[0].createdAt).toISOString();
      }
      loadedRef.current = true;
    } catch {
      setError('Unable to load activity');
    } finally {
      setLoading(false);
    }
  }, [pageSize, filter]);

  const pollForNew = useCallback(async () => {
    if (!latestTimestampRef.current) return;
    if (document.hidden) return;
    try {
      const res = await apiClient.getTeamActivity({ pageSize: 50, filter });
      const newOnes = res.data.filter(
        (e) => e.createdAt && new Date(e.createdAt) > new Date(latestTimestampRef.current!),
      );
      if (newOnes.length > 0) {
        setPendingEvents(newOnes);
      }
    } catch {
      // Silent — polling failure is not user-facing
    }
  }, [filter, pageSize]);

  const loadMore = useCallback(async () => {
    if (!cursorRef.current || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const res = await apiClient.getTeamActivity({
        since: cursorRef.current,
        pageSize,
        filter,
      });
      setEvents((prev) => [...prev, ...res.data]);
      setHasMore(res.hasMore);
      cursorRef.current = res.nextCursor;
    } catch {
      setLoadMoreError('Failed to load more activity');
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, pageSize, filter]);

  const showNewEvents = useCallback(() => {
    setEvents((prev) => [...pendingEvents, ...prev]);
    if (pendingEvents.length > 0 && pendingEvents[0].createdAt) {
      latestTimestampRef.current = new Date(pendingEvents[0].createdAt).toISOString();
    }
    setPendingEvents([]);
  }, [pendingEvents]);

  const refresh = useCallback(() => {
    setPendingEvents([]);
    fetchInitial();
  }, [fetchInitial]);

  useEffect(() => {
    fetchInitial();
  }, [fetchInitial]);

  // Only start polling after initial fetch completes
  useEffect(() => {
    if (!loadedRef.current) return;
    intervalRef.current = setInterval(pollForNew, pollInterval);
    return () => clearInterval(intervalRef.current);
  }, [pollForNew, pollInterval, loading]);

  return {
    events,
    loading,
    loadingMore,
    loadMoreError,
    error,
    hasMore,
    newEventCount: pendingEvents.length,
    loadMore,
    showNewEvents,
    refresh,
  };
}
```

**Key changes from original plan (addresses review findings)**:
- **Separate `loadMoreError` from `error`** — loadMore failures show an inline retry at bottom, NOT wipe all events (UX HIGH fix)
- **`document.hidden` check in `pollForNew`** — pauses polling when tab is not visible (UX HIGH fix)
- **`loadedRef` gating** — polling interval only starts after initial fetch completes, eliminating the timing gap (defensive improvement)

#### 2. Create Time Grouping Utility
**File**: `apps/web/src/lib/time-groups.ts` (NEW)
**Purpose**: Group events into "Today", "Yesterday", date labels

```typescript
import type { AuditEvent } from '@tinyops/shared';

interface TimeGroup {
  label: string;
  events: AuditEvent[];
}

export function groupEventsByTime(events: AuditEvent[]): TimeGroup[] {
  const groups: Map<string, AuditEvent[]> = new Map();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today.getTime() - 86400000);

  for (const event of events) {
    if (!event.createdAt) continue;
    const eventDate = new Date(event.createdAt);
    const eventDay = new Date(eventDate.getFullYear(), eventDate.getMonth(), eventDate.getDate());

    let label: string;
    if (eventDay.getTime() === today.getTime()) {
      label = 'Today';
    } else if (eventDay.getTime() === yesterday.getTime()) {
      label = 'Yesterday';
    } else {
      label = eventDay.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(event);
  }

  return Array.from(groups.entries()).map(([label, events]) => ({ label, events }));
}
```

#### 3. Create ActivityFilterChips Component
**File**: `apps/web/src/components/dashboard/activity-filter-chips.tsx` (NEW)
**Purpose**: Horizontal pill bar for filtering activity by category

```typescript
'use client';

import { cn } from '@/lib/utils';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'policy', label: 'Policies' },
  { key: 'approval', label: 'Approvals' },
  { key: 'team', label: 'Team' },
  { key: 'rule', label: 'Rules' },
  { key: 'integration', label: 'Integrations' },
  { key: 'freeze', label: 'Freezes' },
] as const;

interface Props {
  active: string;
  onChange: (filter: string) => void;
}

export function ActivityFilterChips({ active, onChange }: Props) {
  return (
    <div
      role="toolbar"
      aria-label="Filter activity by category"
      className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide"
    >
      {FILTERS.map((f) => (
        <button
          key={f.key}
          onClick={() => onChange(f.key)}
          aria-pressed={active === f.key}
          className={cn(
            'px-2.5 py-1 rounded-full text-2xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0',
            active === f.key
              ? 'bg-accent/10 text-accent'
              : 'text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary/50',
          )}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}
```

**Key changes from original plan (addresses review findings)**:
- **`role="toolbar"` + `aria-label`** on container (Accessibility HIGH fix)
- **`aria-pressed`** on each button (Accessibility HIGH fix)
- **`overflow-x-auto scrollbar-hide`** for mobile horizontal scroll (Responsiveness HIGH fix)
- **`whitespace-nowrap shrink-0`** prevents chip text wrapping on narrow screens
- **Added `integration` filter** for integration.connected/disconnected actions (Completeness fix)

#### 4. Rebuild TeamActivityFeed Component
**File**: `apps/web/src/components/dashboard/team-activity-feed.tsx`
**Changes**: Complete rewrite incorporating all review findings

```typescript
'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Users, AlertCircle, RefreshCw, Check, X, ArrowUp, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useActivityFeed } from '@/hooks/use-activity-feed';
import { groupEventsByTime } from '@/lib/time-groups';
import { ActivityFilterChips } from './activity-filter-chips';
import type { AuditEvent } from '@tinyops/shared';
import { cn } from '@/lib/utils';

type DotColor = 'success' | 'accent' | 'danger' | 'warning';

function getActionDotColor(action: string): DotColor {
  if (action.includes('created') || action.includes('approved') || action.includes('activated') || action.includes('connected')) return 'success';
  if (action.includes('deleted') || action.includes('denied') || action.includes('deactivated') || action.includes('disconnected') || action.includes('removed')) return 'danger';
  if (action.includes('requested') || action.includes('pending')) return 'warning';
  return 'accent';
}

function formatActionVerb(action: string): string {
  const parts = action.split('.');
  if (parts.length < 2) return action;
  return parts[1].replace(/_/g, ' ');
}

function formatRelativeTime(value: string | Date): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const dotColorClass: Record<DotColor, string> = {
  success: 'bg-success',
  accent: 'bg-accent',
  danger: 'bg-danger',
  warning: 'bg-warning',
};

interface Props {
  canManageMembers?: boolean;
  onInviteClick?: () => void;
}

export function TeamActivityFeed({ canManageMembers, onInviteClick }: Props) {
  const [filter, setFilter] = useState('all');
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const feedTopRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const {
    events, loading, loadingMore, loadMoreError, error, hasMore,
    newEventCount, loadMore, showNewEvents, refresh,
  } = useActivityFeed({ filter: filter === 'all' ? undefined : filter });

  const handleShowNewEvents = useCallback(() => {
    showNewEvents();
    feedTopRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [showNewEvents]);

  // Infinite scroll via IntersectionObserver
  useEffect(() => {
    if (!loadMoreRef.current || !hasMore || loadingMore) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) loadMore(); },
      { threshold: 0.5 },
    );
    observer.observe(loadMoreRef.current);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMore, events.length]);

  const timeGroups = groupEventsByTime(events);

  const animDuration = prefersReducedMotion ? 0 : 0.3;
  const staggerDelay = prefersReducedMotion ? 0 : 0.03;
  const maxStagger = 10;

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-32 mb-4" />
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-7 w-7 rounded-full" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-12 ml-auto" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <h3 className="text-sm font-medium text-content-primary mb-4">Team Activity</h3>
        <div className="flex flex-col items-center gap-3 py-4">
          <AlertCircle className="h-5 w-5 text-danger" />
          <p className="text-xs text-content-tertiary">{error}</p>
          <Button variant="ghost" size="sm" onClick={refresh}>
            <RefreshCw className="h-3 w-3" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      {/* Visually-hidden live region for screen reader announcements */}
      <div className="sr-only" aria-live="polite" role="status">
        {newEventCount > 0 && `${newEventCount} new ${newEventCount === 1 ? 'event' : 'events'} available`}
        {loadingMore && 'Loading more events'}
      </div>

      {/* Header */}
      <div ref={feedTopRef} className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-content-primary">Team Activity</h3>
        <button
          onClick={refresh}
          className="text-content-tertiary hover:text-content-secondary transition-colors p-1"
          aria-label="Refresh activity"
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Filter Chips */}
      <div className="mb-3">
        <ActivityFilterChips active={filter} onChange={setFilter} />
      </div>

      {/* New Events Toast Bar */}
      <AnimatePresence>
        {newEventCount > 0 && (
          <motion.button
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: animDuration }}
            onClick={handleShowNewEvents}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 mb-3 rounded-lg bg-accent/10 text-accent text-2xs font-medium hover:bg-accent/15 transition-colors"
          >
            <ArrowUp className="h-3 w-3" />
            {newEventCount} new {newEventCount === 1 ? 'event' : 'events'}
          </motion.button>
        )}
      </AnimatePresence>

      {/* Event List */}
      {events.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Users className="h-6 w-6 text-content-tertiary" />
          <p className="text-xs text-content-tertiary">
            {filter !== 'all'
              ? `No ${filter} activity yet`
              : canManageMembers
                ? "Your team's activity will appear here"
                : "Your team's activity will appear here once your team starts collaborating"}
          </p>
          {filter !== 'all' ? (
            <Button variant="ghost" size="sm" onClick={() => setFilter('all')}>
              Clear filter
            </Button>
          ) : canManageMembers && onInviteClick ? (
            <Button variant="secondary" size="sm" onClick={onInviteClick}>
              Invite Team Members
            </Button>
          ) : null}
        </div>
      ) : (
        <div role="feed" aria-busy={loadingMore} className="space-y-4">
          {timeGroups.map((group) => (
            <div key={group.label}>
              {/* Time Group Header */}
              <div className="flex items-center gap-2 mb-2">
                <span className="text-2xs font-medium text-content-tertiary uppercase tracking-wider">
                  {group.label}
                </span>
                <div className="flex-1 h-px bg-edge/50" aria-hidden="true" />
              </div>

              {/* Timeline with Connector */}
              <div className="relative pl-4">
                {/* Vertical timeline connector line */}
                <div className="absolute left-[7px] top-3 bottom-3 w-px bg-edge/40" aria-hidden="true" />

                <AnimatePresence>
                  {group.events.map((event, idx) => {
                    const dotColor = getActionDotColor(event.action);
                    const delay = idx < maxStagger ? idx * staggerDelay : maxStagger * staggerDelay;
                    return (
                      <motion.div
                        key={event.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay, duration: animDuration }}
                        className="relative flex items-start sm:items-center gap-3 py-2 px-2 rounded-lg hover:bg-surface-tertiary/50 transition-colors duration-150"
                        role="article"
                        aria-label={`${event.actorName ?? 'Unknown'} ${formatActionVerb(event.action)} ${event.resourceName ?? ''}`}
                      >
                        {/* Timeline dot */}
                        <div
                          className={cn(
                            'absolute -left-4 top-3.5 sm:top-1/2 sm:-translate-y-1/2 h-2 w-2 rounded-full border-2 border-surface-secondary z-10',
                            dotColorClass[dotColor],
                          )}
                          aria-hidden="true"
                        />

                        <Avatar name={event.actorName} email={event.actorEmail} size="sm" />
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span className="text-xs font-medium text-content-primary">
                              {event.actorName ?? event.actorEmail?.split('@')[0] ?? 'Unknown'}
                            </span>
                            <span className="text-xs text-content-tertiary">
                              {formatActionVerb(event.action)}
                            </span>
                            {event.resourceName && (
                              <span className="text-xs text-content-secondary hover:text-accent transition-colors">
                                {event.resourceName}
                              </span>
                            )}
                          </div>
                          {event.createdAt && (
                            <span className="text-2xs text-content-tertiary sm:hidden">
                              {formatRelativeTime(event.createdAt)}
                            </span>
                          )}
                        </div>
                        {event.action === 'approval.requested' && canManageMembers && event.resourceId && (
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="ghost" size="sm"
                              aria-label={`Approve request for ${event.resourceName ?? 'this item'}`}
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  await apiClient.approveRequest(event.resourceId!);
                                  toast.success('Approved');
                                  refresh();
                                } catch (err) { toast.error((err as Error).message); }
                              }}
                            >
                              <Check className="h-3 w-3" />
                            </Button>
                            <Button
                              variant="ghost" size="sm"
                              aria-label={`Deny request for ${event.resourceName ?? 'this item'}`}
                              onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                  await apiClient.denyRequest(event.resourceId!);
                                  toast.success('Denied');
                                  refresh();
                                } catch (err) { toast.error((err as Error).message); }
                              }}
                            >
                              <X className="h-3 w-3" />
                            </Button>
                          </div>
                        )}
                        {event.createdAt && (
                          <span className="text-2xs text-content-tertiary shrink-0 hidden sm:block">
                            {formatRelativeTime(event.createdAt)}
                          </span>
                        )}
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            </div>
          ))}

          {/* Infinite Scroll Sentinel */}
          <div ref={loadMoreRef} className="py-2">
            {loadingMore && (
              <div className="flex justify-center">
                <div className="h-4 w-4 border-2 border-accent/30 border-t-accent rounded-full animate-spin" />
              </div>
            )}
            {loadMoreError && (
              <div className="flex items-center justify-center gap-2">
                <p className="text-2xs text-content-tertiary">{loadMoreError}</p>
                <Button variant="ghost" size="sm" onClick={loadMore}>
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </Button>
              </div>
            )}
          </div>

          {/* View Full Audit Log Link */}
          <Link
            href="/audit-log"
            className="flex items-center justify-center gap-1.5 py-2 text-2xs text-content-tertiary hover:text-accent transition-colors"
          >
            View full audit log
            <ChevronRight className="h-3 w-3" />
          </Link>
        </div>
      )}
    </div>
  );
}
```

**Key changes from original plan (addresses ALL review findings)**:

| Finding | Fix Applied |
|---------|-------------|
| `aria-live` on entire feed re-announces everything (A11y HIGH) | Moved to separate visually-hidden `<div className="sr-only" aria-live="polite">` with targeted announcements |
| `loadMore` failure wipes all events (UX HIGH) | Separate `loadMoreError` state; inline retry at bottom preserving existing events |
| No `useReducedMotion` (Motion LOW) | Added `useReducedMotion()` from framer-motion, sets duration/delay to 0 when true |
| 20-item stagger too slow (Motion MEDIUM) | Capped stagger at 10 items (`maxStagger`), reduced delay to 0.03s. Items 10+ appear immediately. |
| `showNewEvents` doesn't scroll to top (Interaction MEDIUM) | `handleShowNewEvents` calls `scrollIntoView({ behavior: 'smooth' })` on `feedTopRef` |
| Approve/deny buttons no aria-label (A11y MEDIUM) | Added `aria-label="Approve request for {resourceName}"` |
| Decorative elements no aria-hidden (A11y MEDIUM) | Added `aria-hidden="true"` on connector line, separator line, dots |
| Filtered empty state same as "no activity" (UX MEDIUM) | Differentiated: filter active → "No {category} activity yet" + "Clear filter" button |
| Event rows unreadable on mobile (Responsive MEDIUM) | `flex-wrap` on text, `items-start` on mobile, timestamp shown below text on small screens, hidden on desktop (deduped) |
| ExternalLink icon for internal link (Consumer LOW) | Changed to `ChevronRight` |
| Hover state imperceptible (Visual LOW) | Changed from `/30` to `/50` |
| `role="feed"` + `aria-busy` (A11y pattern) | Added on event list container |
| `role="article"` per event (A11y pattern) | Added on each event row with descriptive `aria-label` |
| Timeline dot positioning (Visual MEDIUM) | Increased padding to `pl-4`, dot at `-left-4`, connector at `left-[7px]` for better alignment; dot vertically centered on desktop, top-aligned on mobile |

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **useActivityFeed**: initial fetch populates events and sets hasMore
- **useActivityFeed**: loadMore appends events and updates cursor
- **useActivityFeed**: loadMore failure sets loadMoreError without clearing events
- **useActivityFeed**: polling detects new events and sets newEventCount
- **useActivityFeed**: polling skips when document.hidden is true
- **useActivityFeed**: showNewEvents prepends pending events to list
- **useActivityFeed**: filter change triggers re-fetch from start
- **groupEventsByTime**: groups events into Today, Yesterday, and date labels correctly
- **groupEventsByTime**: handles empty array
- **groupEventsByTime**: handles events from same day grouped together
- **ActivityFilterChips**: renders all 7 filter options with correct aria-pressed states
- **ActivityFilterChips**: calls onChange with correct filter key

#### Integration Tests:
- **TeamActivityFeed**: renders skeleton during loading
- **TeamActivityFeed**: renders time-grouped events after load
- **TeamActivityFeed**: shows new events toast when pending events exist
- **TeamActivityFeed**: infinite scroll triggers loadMore when sentinel is visible
- **TeamActivityFeed**: loadMore error shows inline retry, preserves existing events
- **TeamActivityFeed**: filtered empty state shows category-specific message

### Success Criteria:

#### Automated Verification:
- [ ] Hook and utility unit tests pass (12 test cases)
- [ ] Component integration tests pass (6 test cases)
- [ ] TypeScript compilation succeeds
- [ ] Linting passes

#### Manual Verification:
- [ ] Activity feed loads with time-grouped sections (Today, Yesterday, dates)
- [ ] Scrolling to bottom loads more events seamlessly
- [ ] loadMore failure shows inline retry, does NOT wipe existing events
- [ ] Filter chips work — selecting "Policies" shows only policy events
- [ ] Filter chips scroll horizontally on mobile (no wrapping/overflow)
- [ ] Filtered empty state shows "No policies activity yet" + "Clear filter"
- [ ] New events toast appears after 30s when new activity occurs
- [ ] Clicking toast prepends new events AND scrolls to top
- [ ] Polling pauses when browser tab is hidden
- [ ] Timeline connector line visible on left side
- [ ] "View full audit log" link with ChevronRight navigates to /audit-log
- [ ] Refresh button reloads the feed
- [ ] Approval buttons still work (approve/deny) with accessible labels
- [ ] Empty state still shows invite CTA for owners
- [ ] Error state shows retry button
- [ ] Animations respect prefers-reduced-motion (instant when reduced)
- [ ] Screen reader: live region announces new events, does NOT re-read entire feed

---

## Phase 4: Audit Health Indicator + Failed Event Admin View

### Overview
Surface audit trail health in the admin area with a health card showing ingestion coverage, and a list of failed events for admin remediation. The dead-letter table was created in Phase 1; this phase adds the API endpoints and UI.

### Implementation:

#### 1. Add Audit Health API Endpoint
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Add `getAuditHealth()` method

```typescript
async getAuditHealth(orgId: string) {
  const db = getDb();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);

  const [{ totalEvents }] = await db
    .select({ totalEvents: sql<number>`count(*)::int` })
    .from(auditEvents)
    .where(and(
      eq(auditEvents.orgId, orgId),
      sql`${auditEvents.createdAt} >= ${thirtyDaysAgo}`,
    ));

  const [{ failedCount }] = await db
    .select({ failedCount: sql<number>`count(*)::int` })
    .from(failedAuditEvents)
    .where(and(
      eq(failedAuditEvents.orgId, orgId),
      sql`${failedAuditEvents.createdAt} >= ${thirtyDaysAgo}`,
    ));

  const totalAttempted = totalEvents + failedCount;
  const coverage = totalAttempted > 0
    ? Math.max(0, Math.round((totalEvents / totalAttempted) * 1000) / 10)
    : 100;

  return {
    status: failedCount === 0 ? 'healthy' : 'degraded',
    totalEvents,
    failedCount,
    coverage,
    period: '30d',
  };
}
```

Add import at top:
```typescript
import { failedAuditEvents } from '@tinyops/db';
```

**Key changes from original plan (addresses review findings)**:

| Finding | Fix Applied |
|---------|-------------|
| Health endpoint no org-scoping for failed events (WARNING) | `failedAuditEvents` now has `orgId` column (added in Phase 1), query filters by `eq(failedAuditEvents.orgId, orgId)` |
| Coverage calculation wrong (Consumer BLOCKER) | Formula changed to `totalEvents / (totalEvents + failedCount) * 100` — denominator includes both successful and failed attempts |
| Coverage could be negative (NIT) | Added `Math.max(0, ...)` clamp |

#### 2. Add Failed Events List Endpoint
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Add `getFailedAuditEvents()` method for admin remediation view

```typescript
async getFailedAuditEvents(orgId: string) {
  const db = getDb();
  const rows = await db
    .select()
    .from(failedAuditEvents)
    .where(eq(failedAuditEvents.orgId, orgId))
    .orderBy(desc(failedAuditEvents.createdAt))
    .limit(50);

  return rows;
}
```

#### 3. Add Controller Endpoints
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: Add `GET /api/audit-log/health` and `GET /api/audit-log/failed-events` to `AuditLogController`

```typescript
@Get('health')
async getHealth(@Req() req: AuthenticatedRequest) {
  return this.teamService.getAuditHealth(req.user.orgId);
}

@Get('failed-events')
@Roles('owner', 'admin')
async getFailedEvents(@Req() req: AuthenticatedRequest) {
  return this.teamService.getFailedAuditEvents(req.user.orgId);
}
```

**Note**: `failed-events` endpoint is restricted to owner/admin roles — regular members should not see operational failure details.

#### 4. Add API Client Methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getAuditHealth` and `getFailedAuditEvents` methods

```typescript
getAuditHealth: () =>
  request<{
    status: 'healthy' | 'degraded';
    totalEvents: number;
    failedCount: number;
    coverage: number;
    period: string;
  }>('/api/audit-log/health'),

getFailedAuditEvents: () =>
  request<Array<{
    id: string;
    orgId: string;
    payload: Record<string, unknown>;
    errorMessage: string;
    errorStack: string | null;
    createdAt: string;
  }>>('/api/audit-log/failed-events'),
```

#### 5. Create AuditHealthCard Component
**File**: `apps/web/src/components/audit/audit-health-card.tsx` (NEW)
**Purpose**: Admin-facing card showing audit trail integrity status with link to failed events

```typescript
'use client';

import { useEffect, useState } from 'react';
import { Shield, ShieldAlert, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { apiClient } from '@/lib/api-client';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface AuditHealth {
  status: 'healthy' | 'degraded';
  totalEvents: number;
  failedCount: number;
  coverage: number;
  period: string;
}

export function AuditHealthCard() {
  const [health, setHealth] = useState<AuditHealth | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient.getAuditHealth()
      .then(setHealth)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="rounded-xl border border-edge bg-surface-secondary p-5">
        <Skeleton className="h-5 w-40 mb-3" />
        <Skeleton className="h-4 w-64 mb-2" />
        <Skeleton className="h-2 w-full" />
      </div>
    );
  }

  if (!health) return null;

  const isHealthy = health.status === 'healthy';

  return (
    <div className="rounded-xl border border-edge bg-surface-secondary p-5">
      <div className="flex items-center gap-2 mb-3">
        {isHealthy ? (
          <Shield className="h-4 w-4 text-success" />
        ) : (
          <ShieldAlert className="h-4 w-4 text-warning" />
        )}
        <h3 className="text-sm font-medium text-content-primary">Audit Trail Health</h3>
      </div>

      <div className="flex items-center gap-2 mb-3">
        <div className={cn(
          'h-2 w-2 rounded-full',
          isHealthy ? 'bg-success' : 'bg-warning',
        )} />
        <span className="text-xs font-medium text-content-primary">
          {isHealthy ? 'Healthy' : 'Degraded'}
        </span>
        <span className="text-2xs text-content-tertiary ml-auto">
          Last {health.period}: {health.totalEvents.toLocaleString()} events
        </span>
      </div>

      {!isHealthy && (
        <Link
          href="/audit-log?tab=failed"
          className="flex items-center gap-1.5 text-2xs text-warning hover:text-warning/80 transition-colors mb-3"
        >
          {health.failedCount} event{health.failedCount !== 1 ? 's' : ''} failed to record — view details
          <ChevronRight className="h-3 w-3" />
        </Link>
      )}

      {/* Coverage Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-2xs text-content-tertiary">Event ingestion</span>
          <span className="text-2xs font-medium text-content-secondary">{health.coverage}%</span>
        </div>
        <div className="h-1.5 rounded-full bg-surface-tertiary overflow-hidden">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500',
              isHealthy ? 'bg-success' : 'bg-warning',
            )}
            style={{ width: `${health.coverage}%` }}
          />
        </div>
      </div>
    </div>
  );
}
```

**Key changes from original plan (addresses review findings)**:
- **Degraded state links to `/audit-log?tab=failed`** instead of showing dead-end text (Consumer HIGH fix — admin now has a next step)
- **Uses `ChevronRight`** for internal navigation (Consumer LOW fix)

#### 6. Add AuditHealthCard to Audit Log Page
**File**: `apps/web/src/app/(dashboard)/audit-log/page.tsx`
**Changes**: Add the `<AuditHealthCard />` component above the existing filters/table

```typescript
import { AuditHealthCard } from '@/components/audit/audit-health-card';

// In the JSX, above the existing filters/table:
<AuditHealthCard />
```

#### 7. Add Failed Events Tab/View to Audit Log Page
**File**: `apps/web/src/app/(dashboard)/audit-log/page.tsx`
**Changes**: Add a `tab=failed` view that shows the failed events list when linked from the health card

This is a lightweight addition — when `?tab=failed` is in the URL, show a table of failed events from `getFailedAuditEvents()` with columns: Date, Action (from payload), Error, Status. The exact UI follows the existing table patterns in the audit log page.

This addresses the consumer review finding that admins see "degraded" but have no remediation path in the product.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **getAuditHealth — healthy**: returns status "healthy" when failedCount is 0, coverage 100
- **getAuditHealth — degraded**: returns status "degraded" with correct counts when failures exist
- **getAuditHealth — coverage calculation**: 100 total events + 3 failed = 100/103 = 97.1% coverage
- **getAuditHealth — org-scoped**: only counts failed events for the requesting org (not cross-tenant)
- **getAuditHealth — no events**: returns "healthy", 100% coverage, 0 total
- **getFailedAuditEvents**: returns failed events for the org, ordered by createdAt DESC
- **AuditHealthCard**: renders healthy state with green indicators
- **AuditHealthCard**: renders degraded state with warning text, failure count, and link to failed events

#### Integration Tests:
- **Dead letter flow**: Simulate DB failure in audit write, verify event lands in failed_audit_events table with orgId
- **Health endpoint**: Create audit events + failed events for 2 orgs, verify /api/audit-log/health returns correct per-org aggregation (no cross-tenant leak)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass (8 test cases)
- [ ] Integration tests pass (2 test cases)
- [ ] TypeScript compilation succeeds
- [ ] Schema export includes `failedAuditEvents`

#### Manual Verification:
- [ ] Audit health card appears on audit log page
- [ ] Shows "Healthy" with green indicator and 100% bar when no failures
- [ ] After simulating a failure, shows "Degraded" with amber warning, failure count, and "view details" link
- [ ] "View details" link navigates to `/audit-log?tab=failed`
- [ ] Failed events view shows the failed events with date, action, error message
- [ ] Coverage percentage is correct: `successful / (successful + failed) * 100`
- [ ] Failed event appears in `failed_audit_events` table with full payload, error details, AND orgId
- [ ] Health endpoint returns only the requesting org's data (verify with 2 test orgs)

---

## Testing Strategy

Tests are **not** optional — they are a completion requirement for each phase. The approach is TDD:
- Write tests alongside or before implementation
- Each phase includes its own test specifications above
- A phase is not complete until its tests are written and passing

**Total test count across all phases:**
- Phase 1: 6 unit + 3 integration = 9 tests
- Phase 2: 7 unit + 1 integration = 8 tests
- Phase 3: 12 unit + 6 integration = 18 tests
- Phase 4: 8 unit + 2 integration = 10 tests
- **Total: 33 unit tests + 12 integration tests = 45 tests**

## Performance Considerations

- **Cursor pagination eliminates COUNT queries** — the `pageSize + 1` trick determines `hasMore` without a separate count
- **Existing index** `idx_audit_events_org_created` on `(orgId, createdAt)` covers cursor queries efficiently
- **Retry delays are bounded** — max 2 retries with 1s + 2s = 3s total, non-blocking (fire-and-forget pattern preserved)
- **Dead letter writes are rare** — only after 3 failed attempts, so the additional table has minimal write load
- **Frontend polling** at 30s intervals is lightweight; pauses when tab is hidden via `document.hidden` check; new-event detection filters client-side
- **Animation stagger capped at 10 items** — prevents long stagger chains on large pages

## Migration Notes

- **Database migration required** in Phase 1: `failed_audit_events` table (moved from Phase 4 to eliminate cross-phase symbol dependency)
- Generate with `pnpm --filter @tinyops/db drizzle-kit generate`, apply with `DATABASE_URL=... pnpm --filter @tinyops/db db:migrate`
- **No data migration needed** — existing audit_events data is unaffected
- **API contract change** in Phase 2: activity endpoint switches from `{ data, page, pageSize }` to `{ data, hasMore, nextCursor }`. The only consumer is `team-activity-feed.tsx` which is rewritten in Phase 3, so there's no backwards-compatibility concern if Phases 2 and 3 ship together.
- **Phase ordering matters**: Phase 1 can ship independently. Phases 2 + 3 must ship together. Phase 4 can ship independently (dead-letter table already exists from Phase 1).

## Review Findings Addressed

### Round 1 — All findings resolved:

| Source | Severity | Finding | Resolution |
|--------|----------|---------|------------|
| Senior | BLOCKING | Dead-letter import references Phase 4 symbol | Moved schema + migration to Phase 1; static import |
| Senior | BLOCKING (text) | AuditModule @Global text contradicts code | Removed misleading text; added explicit note about @Global addition |
| Consumer | BLOCKER | Coverage formula mathematically wrong | Fixed: `totalEvents / (totalEvents + failedCount)` |
| Senior | WARNING | Health endpoint cross-tenant leak | Added `orgId` column to `failedAuditEvents`; query filters by org |
| Senior | WARNING | Dynamic import unnecessary | Changed to static import |
| Consumer | HIGH | No alerting on degradation | Dead-letter success logs at `error` level for monitoring tool pickup (Sentry/PagerDuty) |
| Consumer | HIGH | No failed event remediation | Added `/api/audit-log/failed-events` endpoint + admin view + link from health card |
| Consumer | HIGH | No person-level filter | Documented as future enhancement (requires actor search UI) |
| UX | HIGH | `aria-live` on entire feed | Moved to separate sr-only div with targeted announcements |
| UX | HIGH | Filter chips no `aria-pressed` | Added `aria-pressed` + `role="toolbar"` |
| UX | HIGH | Filter chips no mobile overflow | Added `overflow-x-auto scrollbar-hide` |
| UX | HIGH | `loadMore` failure wipes events | Separate `loadMoreError` state; inline retry |
| UX | HIGH | Polling wasteful / no visibility check | Added `document.hidden` check |
| UX | MEDIUM | `showNewEvents` no scroll to top | Added `scrollIntoView` via `feedTopRef` |
| UX | MEDIUM | Timeline connector fragile positioning | Adjusted padding/positioning for alignment |
| UX | MEDIUM | Approve/deny no aria-label | Added descriptive labels |
| UX | MEDIUM | Decorative elements no aria-hidden | Added `aria-hidden="true"` |
| UX | MEDIUM | Stagger too slow (1.25s) | Capped at 10 items, reduced delay to 0.03s |
| UX | MEDIUM | Filtered empty state identical | Differentiated with category name + "Clear filter" button |
| UX | MEDIUM | Event rows unreadable on mobile | Responsive flex-wrap layout, mobile timestamp below |
| Consumer | MODERATE | No click-through to resource | Documented as future enhancement |
| Consumer | MODERATE | Polling refetches full page | Mitigated with `document.hidden`; dedicated count endpoint deferred |
| Consumer | MODERATE | No dismiss for new-events toast | Toast is non-intrusive (banner, not modal); clicking shows events |
| Consumer | MODERATE | `retried` column implies missing feature | Removed column from schema |
| UX | LOW | No `useReducedMotion` | Added from framer-motion |
| UX | LOW | Hover state imperceptible | Changed to `/50` |
| Consumer | LOW | ExternalLink icon for internal link | Changed to `ChevronRight` |
| Consumer | LOW | Empty state copy verbose | Context-aware copy based on filter state |
| Senior | NIT | `IMPORTANT_ACTIONS` dropped silently | Documented as deliberate UX change |
| Validator | FALSE POSITIVE | text-2xs unverified | Confirmed: exists in tailwind.config.ts line 39 |
| Validator | FALSE POSITIVE | ArrowUp import | Confirmed: exists in lucide-react |
| Validator | FALSE POSITIVE | Polling race condition | Guard clause handles correctly |
| Validator | FALSE POSITIVE | Filter prefix fragile | All AuditAction types follow prefix.verb |

## References

- Issue #112: [CRITICAL] Audit trail silently drops events on write failure
- Issue #114: [BUG] Team activity API parameter mismatch — frontend sends 'since', backend expects 'page'
- Business review: Scores — Business 9/10, Tech 4/10, UX 3/10. Verdict: fix immediately.
- UX review: Linear-inspired timeline, Vanta-inspired health indicators, infinite scroll, filter chips
- Consumer review: Blocker (silent audit loss), High Friction (stuck pagination), Moderate Friction (no feed-to-log bridge)
- Existing patterns: `apps/web/src/components/rule-builder/repo-picker.tsx` (IntersectionObserver), `apps/web/src/app/(dashboard)/rules/page.tsx:423` (scrollbar-hide overflow)
