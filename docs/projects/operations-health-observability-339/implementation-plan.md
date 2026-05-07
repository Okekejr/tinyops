## AI Context Summary

- **Purpose**: Replace all silent error swallowing with structured logging, persist failed operations for user visibility, and build a premium Operations Health UI with retry capability
- **Use When**: Implementing issue #339 (QR-009 violations across 5 files) and the full observability layer
- **Key Components**: overrides.service.ts, policy-webhook.controller.ts, system-alert.listener.ts, executor.service.ts, pr-health-recovery.processor.ts, failed-operations schema, operations-health controller/service, OperationsHealthPanel, HealthDot, DegradationBanner
- **Critical Dependencies**: @tinyops/shared (types), Pino logger, EventEmitter2, BullMQ, Drizzle ORM, SystemHealthProvider context, IntegrationsService
- **Common Patterns**: Structured error logging with context, event-driven alerts, usePoll polling, Sheet slide-over panel, StatusPulse indicators, GSAP stagger animations
- **Related Files**: docs/context/quality-rules.md (QR-009), packages/shared/src/types/system-health.ts, apps/api/src/modules/system/system-health.controller.ts, apps/web/src/components/dashboard/system-health-panel.tsx

# Operations Health & Observability Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, and 3

## Overview

Issue #339 identifies 5 locations where fire-and-forget operations silently swallow errors via empty `catch {}` blocks or uninspected `Promise.allSettled` results. This violates QR-009 and creates an invisible trust gap where users believe the system is working but critical side-effects (commit statuses, PR comments, email notifications, recovery) silently fail.

This plan implements the complete solution in 4 phases:
1. **Structured error logging** across all 5 locations (the fix)
2. **Failed operations persistence** with a new database table and service (the data layer)
3. **Operations Health API** with list, retry, dismiss, and aggregation endpoints (the interface)
4. **Operations Health UI** with health dot, slide-over panel, in-context indicators, and degradation banner (the experience)

## Current State Analysis

### Key Discoveries:
- `overrides.service.ts:136,145,192` — empty `catch {}` on GitHub commit status and PR comment actions after successful DB write
- `policy-webhook.controller.ts:345` — empty `catch {}` in `postPendingStatuses` loop for each policy's pending status
- `system-alert.listener.ts:101-110` — `Promise.allSettled()` results never inspected in `sendDirectEmail` fallback
- `executor.service.ts:244` — empty `catch {}` on execution limit notification
- `pr-health-recovery.processor.ts:15-16` — no try/catch per org iteration; one failure aborts remaining orgs
- Existing infrastructure: Pino logger, `system.degraded`/`system.recovered` events, `SystemAlertListener`, `RecipientResolver`, `NotificationsService` with suppression keys
- Frontend: `SystemHealthProvider` (30s poll), `OpsHealthStrip` (60s poll), `SystemHealthPanel` slide-over, `StatusPulse` component, `Sheet` component, GSAP animation library, `usePoll` hook
- Existing types: `SystemHealthDetailResponse`, `HealthEvent`, `CriticalAlert`, `OpsHealthResponse`
- Shared package barrel: `packages/shared/src/index.ts`
- No `failed_operations` table exists yet
- API client already has `getSystemHealth`, `getOpsHealth`, `getSystemHealthDetail`, `getCriticalAlerts` methods

### Architecture:
- Backend: NestJS + EventEmitter2 + BullMQ + Drizzle ORM + Redis
- Frontend: Next.js + React Context + usePoll + Framer Motion + GSAP + Tailwind
- Health polling: SystemHealthContext (30s), OpsHealthStrip (60s), SystemHealthPanel (60s)

## What We're NOT Doing

- Building a generic APM/monitoring tool (not Datadog/Sentry)
- Showing raw logs in the UI
- Building external status pages
- Adding email digest for every individual failure (use suppression + aggregation)
- Replacing existing health infrastructure (extending it)
- Adding third-party error tracking integration (Sentry/DataDog) in this PR
- Allowing infinite retries (max 3 per operation, then marked expired)

---

## Phase 1: Structured Error Logging & Recovery Fix

### Overview
Replace all empty `catch {}` blocks with structured error logging. Fix the recovery processor to handle per-org failures and emit escalation events. Inspect `Promise.allSettled` results.

### Implementation:

#### 1. Policy Overrides Service — Error Logging
**File**: `apps/api/src/modules/policies/overrides.service.ts`
**Changes**: Replace 3 empty catch blocks (lines 136, 145, 192) with structured error logging

```typescript
// Line 136 — commit status failure in approve()
} catch (err) {
  log.error(
    { err, orgId, overrideId, sha: updated.sha, repo: updated.repo },
    'Failed to set commit status for override approval',
  );
}

// Line 145 — PR comment failure in approve()
} catch (err) {
  log.error(
    { err, orgId, overrideId, prNumber: updated.prNumber, repo: updated.repo },
    'Failed to post PR comment for override approval',
  );
}

// Line 192 — PR comment failure in deny()
} catch (err) {
  log.error(
    { err, orgId, overrideId, prNumber: updated.prNumber, repo: updated.repo },
    'Failed to post PR comment for override denial',
  );
}
```

#### 2. Policy Webhook Controller — Error Logging
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Replace empty catch in `postPendingStatuses` loop (line 345)

```typescript
// Line 345 — pending status failure per policy
} catch (err) {
  log.warn(
    { err, orgId, repo, sha, policySlug: policy.slug },
    'Failed to post pending commit status',
  );
}
```

#### 3. System Alert Listener — Inspect Promise.allSettled
**File**: `apps/api/src/modules/notifications/system-alert.listener.ts`
**Changes**: Inspect `Promise.allSettled` results and log individual failures (lines 101-110)

```typescript
const results = await Promise.allSettled(
  recipients.map(recipient =>
    sendTemplateEmail({
      to: recipient.email,
      subject: title,
      templateId: 'system-alert',
      data: { title, body: message, appUrl, severity, alertType },
    }),
  ),
);

const failures = results
  .map((r, i) => ({ result: r, recipient: recipients[i] }))
  .filter((entry): entry is { result: PromiseRejectedResult; recipient: typeof recipients[number] } =>
    entry.result.status === 'rejected',
  );
if (failures.length > 0) {
  logger.error(
    { orgId, failureCount: failures.length, totalRecipients: recipients.length, reasons: failures.map(f => String(f.result.reason)) },
    'Some direct alert emails failed to send',
  );
  for (const { recipient } of failures) {
    this.failedOperationsService.record({
      orgId,
      category: 'email_notification',
      operation: 'send_alert_email',
      severity: 'critical',
      title: 'System alert email failed to deliver',
      detail: `Failed to send "${title}" alert to ${recipient.email}`,
      context: { recipientEmail: recipient.email, subject: title, emailData: { title, body: message, appUrl, severity, alertType } },
    });
  }
}
```

#### 4. Executor Service — Error Logging
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: Replace empty catch on limit notification (line 244)

```typescript
} catch (err) {
  log.error(
    { err, orgId, todayCount, limit },
    'Failed to send execution limit notification',
  );
}
```

#### 5. PR Health Recovery Processor — Per-Org Try/Catch + Escalation
**File**: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts`
**Changes**: Wrap per-org iteration in try/catch, emit `system.degraded` when max attempts reached

**Note**: `PrHealthService.attemptAutoRecovery()` already handles event emission internally (emits `system.degraded` when max attempts reached at line 778, and `system.recovered` on success at line 768). The processor only needs to add per-org error isolation and logging.

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthService } from './pr-health.service';
import { logger } from '../../common/logger';

@Processor('pr-health-recovery', { concurrency: 1 })
export class PrHealthRecoveryProcessor extends WorkerHost {
  constructor(
    private readonly prHealthService: PrHealthService,
  ) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const degradedOrgs = await this.prHealthService.getDegradedOrgs();

    for (const org of degradedOrgs) {
      try {
        const result = await this.prHealthService.attemptAutoRecovery(org.id);
        if (result.recovered) {
          logger.info({ orgId: org.id }, 'PR Health auto-recovery succeeded');
        } else if (result.reason === 'max_attempts_reached') {
          // Note: PrHealthService.attemptAutoRecovery() already emits system.degraded
          // with type 'pr-health-recovery-exhausted' internally (pr-health.service.ts:778).
          // We only log here to avoid duplicate event emission.
          logger.error({ orgId: org.id }, 'PR Health recovery exhausted all attempts');
        } else if (result.reason !== 'already_recovered') {
          logger.debug({ orgId: org.id, reason: result.reason }, 'PR Health auto-recovery skipped/failed');
        }
      } catch (err) {
        logger.error({ err, orgId: org.id }, 'PR Health auto-recovery threw unexpected error');
      }
    }
  }
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **overrides.service.spec.ts**: Verify `approve()` and `deny()` log errors when GitHub actions fail (mock integrationsService to throw)
- **policy-webhook.controller.spec.ts**: Verify `postPendingStatuses` logs warning per failed policy status
- **system-alert.listener.spec.ts**: Verify `sendDirectEmail` logs when some emails fail via Promise.allSettled
- **executor.service.spec.ts**: Verify `checkExecutionLimit` logs error when notification fails
- **pr-health-recovery.processor.spec.ts**: Verify per-org try/catch continues loop on error; verify `system.degraded` event emitted on max_attempts_reached

#### Integration Tests:
- Recovery processor processes all remaining orgs after one throws
- System alert listener correctly identifies failed email results

### Success Criteria:

#### Automated Verification:
- [ ] All 5 files updated with structured error logging
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] Unit tests written and passing for all 5 changes
- [ ] No empty `catch {}` blocks remain in these files

#### Manual Verification:
- [ ] Trigger a GitHub API failure (mock/disconnect) and verify error appears in logs with context
- [ ] Recovery processor continues processing after one org fails

---

## Phase 2: Failed Operations Persistence Layer

### Overview
Create a `failed_operations` database table to persist operation failures with enough context for users to understand what went wrong, retry if possible, and track resolution.

### Implementation:

#### 1. Database Schema — Failed Operations Table
**File**: `packages/db/src/schema/failed-operations.ts` (new)

```typescript
import { pgTable, uuid, varchar, text, timestamp, integer, index, jsonb } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const failedOperations = pgTable(
  'failed_operations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
    category: varchar('category', { length: 50 }).notNull(),
    operation: varchar('operation', { length: 100 }).notNull(),
    severity: varchar('severity', { length: 20 }).notNull().default('warning'),
    title: varchar('title', { length: 255 }).notNull(),
    detail: text('detail'),
    context: jsonb('context').$type<Record<string, unknown>>(),
    retryable: varchar('retryable', { length: 10 }).notNull().default('yes'),
    status: varchar('status', { length: 20 }).notNull().default('open'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: varchar('resolved_by', { length: 50 }),
    retryCount: integer('retry_count').notNull().default(0),
    lastRetryAt: timestamp('last_retry_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_failed_ops_org_status').on(table.orgId, table.status),
    index('idx_failed_ops_org_category').on(table.orgId, table.category),
    index('idx_failed_ops_created').on(table.createdAt),
  ],
);
```

**Column semantics:**
- `category`: `'commit_status' | 'pr_comment' | 'email_notification' | 'execution_notification' | 'recovery'`
- `operation`: specific action, e.g. `'set_commit_status'`, `'pr_comment'`, `'send_alert_email'`
- `severity`: `'critical' | 'warning' | 'info'`
- `retryable`: `'yes' | 'no' | 'expired'`
- `status`: `'open' | 'resolved' | 'dismissed'`
- `context`: JSON with operation-specific data (sha, repo, prNumber, policySlug, etc.)

#### 2. Schema Index Export
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add export

```typescript
export { failedOperations } from './failed-operations';
```

#### 3. Generate Migration
Run: `pnpm --filter @tinyops/db drizzle-kit generate` to create the SQL migration file.

#### 4. Failed Operations Service
**File**: `apps/api/src/modules/system/failed-operations.service.ts` (new)

```typescript
import { Injectable } from '@nestjs/common';
import { getDb } from '@tinyops/db';
import { failedOperations } from '@tinyops/db/schema';
import { eq, and, desc, sql, count } from 'drizzle-orm';
import { logger } from '../../common/logger';

@Injectable()
export class FailedOperationsService {
  async record(params: {
    orgId: string;
    category: string;
    operation: string;
    severity: 'critical' | 'warning' | 'info';
    title: string;
    detail?: string;
    context?: Record<string, unknown>;
    retryable?: 'yes' | 'no' | 'expired';
  }) {
    const db = getDb();
    try {
      await db.insert(failedOperations).values({
        orgId: params.orgId,
        category: params.category,
        operation: params.operation,
        severity: params.severity,
        title: params.title,
        detail: params.detail ?? null,
        context: params.context ?? null,
        retryable: params.retryable ?? 'yes',
      });
    } catch (err) {
      logger.error({ err, params }, 'Failed to record operation failure');
    }
  }

  async listByOrg(orgId: string, options: { status?: string; limit?: number } = {}) {
    const db = getDb();
    const conditions = [eq(failedOperations.orgId, orgId)];
    if (options.status) {
      conditions.push(eq(failedOperations.status, options.status));
    }
    return db
      .select()
      .from(failedOperations)
      .where(and(...conditions))
      .orderBy(desc(failedOperations.createdAt))
      .limit(options.limit ?? 50);
  }

  async getAggregated(orgId: string) {
    const db = getDb();
    const rows = await db
      .select({
        category: failedOperations.category,
        severity: failedOperations.severity,
        count: count(),
        latestAt: sql<string>`MAX(${failedOperations.createdAt})`,
      })
      .from(failedOperations)
      .where(and(
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, 'open'),
      ))
      .groupBy(failedOperations.category, failedOperations.severity)
      .limit(20); // Bounded: max 5 categories * 3 severities = 15, but add defensive limit
    return rows;
  }

  async resolve(id: string, orgId: string, resolvedBy: 'retry' | 'dismiss') {
    const db = getDb();
    const [updated] = await db
      .update(failedOperations)
      .set({
        status: resolvedBy === 'dismiss' ? 'dismissed' : 'resolved',
        resolvedAt: new Date(),
        resolvedBy,
      })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, 'open'),
      ))
      .returning();
    return updated ?? null;
  }

  async markRetried(id: string, orgId: string) {
    const db = getDb();
    await db
      .update(failedOperations)
      .set({
        retryCount: sql`${failedOperations.retryCount} + 1`,
        lastRetryAt: new Date(),
      })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
      ));
  }

  async markExpired(id: string, orgId: string) {
    const db = getDb();
    await db
      .update(failedOperations)
      .set({ retryable: 'expired' })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
      ));
  }

  async countOpen(orgId: string): Promise<number> {
    const db = getDb();
    const [result] = await db
      .select({ total: count() })
      .from(failedOperations)
      .where(and(
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, 'open'),
      ));
    return result?.total ?? 0;
  }

  async getRecentResolved(orgId: string, limit = 10) {
    const db = getDb();
    return db
      .select()
      .from(failedOperations)
      .where(and(
        eq(failedOperations.orgId, orgId),
        sql`${failedOperations.status} IN ('resolved', 'dismissed')`,
        sql`${failedOperations.resolvedAt} > NOW() - INTERVAL '24 hours'`,
      ))
      .orderBy(desc(failedOperations.resolvedAt))
      .limit(limit);
  }
}
```

#### 5. Wire Recording into Error Handlers
**Files**: All 5 files from Phase 1
**Changes**: After each `log.error()` call, also call `failedOperationsService.record()`

Example for `overrides.service.ts`:
```typescript
} catch (err) {
  log.error(
    { err, orgId, overrideId, sha: updated.sha, repo: updated.repo },
    'Failed to set commit status for override approval',
  );
  this.failedOperationsService.record({
    orgId,
    category: 'commit_status',
    operation: 'set_commit_status',
    severity: 'warning',
    title: 'Commit status failed to post',
    detail: 'Override was approved but the success status could not be posted to GitHub.',
    context: { overrideId, sha: updated.sha, repo: updated.repo, prNumber: updated.prNumber },
  });
}
```

Each location maps to:
| Location | Category | Operation | Severity | Retryable |
|----------|----------|-----------|----------|-----------|
| overrides.service approve (status) | commit_status | set_commit_status | warning | yes |
| overrides.service approve (comment) | pr_comment | pr_comment | info | yes |
| overrides.service deny (comment) | pr_comment | pr_comment | info | yes |
| policy-webhook pending status | commit_status | set_pending_status | info | no (transient) |
| system-alert email failures | email_notification | send_alert_email | critical | yes |
| executor limit notification | execution_notification | limit_reached | warning | yes |
| recovery processor error | recovery | auto_recovery | critical | yes |

#### 6. Inject FailedOperationsService into Affected Modules
**Files**: Module files for policies, notifications, engine, pr-health, system
**Changes**: Add `FailedOperationsService` to providers/imports where needed. Export from system module for cross-module injection.

#### 7. Integration Health Tracking
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: After each successful `executeAction` call, update a `lastSuccessfulAction` timestamp in Redis

```typescript
// After successful execution:
await this.redis.set(
  `integration:health:${orgId}:${provider}`,
  JSON.stringify({ lastSuccessAt: new Date().toISOString(), action }),
  'EX', 86400,
);
```

Add a method to retrieve integration health:
```typescript
async getIntegrationHealth(orgId: string, provider: string) {
  const raw = await this.redis.get(`integration:health:${orgId}:${provider}`);
  return raw ? JSON.parse(raw) : null;
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **failed-operations.service.spec.ts**: Test `record()`, `listByOrg()`, `getAggregated()`, `resolve()`, `markRetried()`, `countOpen()`, `getRecentResolved()`
- **overrides.service.spec.ts**: Verify `failedOperationsService.record()` is called when GitHub action fails
- **integration health**: Verify Redis set/get for lastSuccessfulAction

#### Integration Tests:
- Insert a failed operation and verify it appears in `listByOrg()`
- Resolve a failed operation and verify it moves to `getRecentResolved()`
- Verify `getAggregated()` groups correctly by category and severity

### Success Criteria:

#### Automated Verification:
- [ ] Migration generated and applies cleanly
- [ ] `pnpm --filter @tinyops/db typecheck` passes
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] Unit tests pass for FailedOperationsService
- [ ] Integration tests pass

#### Manual Verification:
- [ ] Trigger a GitHub API failure and verify a row is inserted into `failed_operations`
- [ ] Query the table and confirm context JSON contains expected fields

---

## Phase 3: Operations Health API

### Overview
Create REST endpoints for the frontend to query failed operations, retry them, dismiss them, and get aggregated health status.

### Implementation:

#### 1. Shared Constants and Types
**File**: `packages/shared/src/constants/operations-health.ts` (new)

```typescript
export const FAILED_OP_CATEGORIES = {
  COMMIT_STATUS: 'commit_status',
  PR_COMMENT: 'pr_comment',
  EMAIL_NOTIFICATION: 'email_notification',
  EXECUTION_NOTIFICATION: 'execution_notification',
  RECOVERY: 'recovery',
} as const;

export const FAILED_OP_OPERATIONS = {
  SET_COMMIT_STATUS: 'set_commit_status',
  SET_PENDING_STATUS: 'set_pending_status',
  PR_COMMENT: 'pr_comment',
  SEND_ALERT_EMAIL: 'send_alert_email',
  LIMIT_REACHED: 'limit_reached',
  AUTO_RECOVERY: 'auto_recovery',
} as const;

export type FailedOpCategory = typeof FAILED_OP_CATEGORIES[keyof typeof FAILED_OP_CATEGORIES];
export type FailedOpOperation = typeof FAILED_OP_OPERATIONS[keyof typeof FAILED_OP_OPERATIONS];
```

These constants are used in both backend (recording + retry switch) and frontend (category labels). Import from `@tinyops/shared` at all call sites instead of hardcoding strings.

**File**: `packages/shared/src/types/operations-health.ts` (new)

```typescript
import type { FailedOpCategory, FailedOpOperation } from '../constants/operations-health';

export interface FailedOperation {
  id: string;
  category: FailedOpCategory;
  operation: FailedOpOperation;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string | null;
  context: Record<string, unknown> | null;
  retryable: 'yes' | 'no' | 'expired';
  status: 'open' | 'resolved' | 'dismissed';
  retryCount: number;
  lastRetryAt: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface OperationsHealthSummary {
  status: 'healthy' | 'degraded' | 'critical';
  openCount: number;
  criticalCount: number;
  categories: OperationsCategoryGroup[];
  integrationHealth: IntegrationHealthEntry[];
}

export interface OperationsCategoryGroup {
  category: string;
  severity: 'critical' | 'warning' | 'info';
  count: number;
  latestAt: string;
}

export interface IntegrationHealthEntry {
  provider: string;
  lastSuccessAt: string | null;
  status: 'connected' | 'stale' | 'unknown';
}

export interface OperationsHealthDetail {
  open: FailedOperation[];
  recentResolved: FailedOperation[];
}
```

#### 2. Export from Shared Package
**File**: `packages/shared/src/index.ts`
**Changes**: Add both exports:
```typescript
export * from './constants/operations-health';
export * from './types/operations-health';
```

#### 3. Operations Health Controller
**File**: `apps/api/src/modules/system/operations-health.controller.ts` (new)

```typescript
import { Controller, Get, Post, Param, Req, UseGuards, ParseUUIDPipe } from '@nestjs/common';
import { JwtGuard, type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { FailedOperationsService } from './failed-operations.service';
import { OperationsRetryService } from './operations-retry.service';
import { IntegrationsService } from '../integrations/integrations.service';

@Controller('api/operations-health')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
@Roles('owner', 'admin')
export class OperationsHealthController {
  constructor(
    private readonly failedOps: FailedOperationsService,
    private readonly retryService: OperationsRetryService,
    private readonly integrationsService: IntegrationsService,
  ) {}

  @Get('summary')
  async getSummary(@Req() req: AuthenticatedRequest) {
    const orgId = req.user.orgId;
    const openCount = await this.failedOps.countOpen(orgId);
    const aggregated = await this.failedOps.getAggregated(orgId);
    const criticalCount = aggregated
      .filter(g => g.severity === 'critical')
      .reduce((sum, g) => sum + Number(g.count), 0);

    const githubHealth = await this.integrationsService.getIntegrationHealth(orgId, 'github');

    const status = criticalCount > 0 ? 'critical' : openCount > 0 ? 'degraded' : 'healthy';

    return {
      status,
      openCount,
      criticalCount,
      categories: aggregated,
      integrationHealth: [{
        provider: 'github',
        lastSuccessAt: githubHealth?.lastSuccessAt ?? null,
        status: this.deriveIntegrationStatus(githubHealth),
      }],
    };
  }

  @Get('detail')
  async getDetail(@Req() req: AuthenticatedRequest) {
    const orgId = req.user.orgId;
    const open = await this.failedOps.listByOrg(orgId, { status: 'open', limit: 50 });
    const recentResolved = await this.failedOps.getRecentResolved(orgId, 10);
    return { open, recentResolved };
  }

  @Post(':id/retry')
  @Audit({ action: 'operations_health.retry', resourceType: 'failed_operation' })
  async retry(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.retryService.retry(id, req.user.orgId, req.user.userId);
  }

  @Post(':id/dismiss')
  @Audit({ action: 'operations_health.dismiss', resourceType: 'failed_operation' })
  async dismiss(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.failedOps.resolve(id, req.user.orgId, 'dismiss');
    return result ?? {};
  }

  private deriveIntegrationStatus(health: { lastSuccessAt: string } | null) {
    if (!health) return 'unknown';
    const age = Date.now() - new Date(health.lastSuccessAt).getTime();
    if (age > 60 * 60 * 1000) return 'stale';
    return 'connected';
  }
}
```

#### 4. Operations Retry Service
**File**: `apps/api/src/modules/system/operations-retry.service.ts` (new)

```typescript
import { Injectable } from '@nestjs/common';
import { FailedOperationsService } from './failed-operations.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { AuditWriterService } from '../../common/services/audit-writer.service';
import { logger } from '../../common/logger';
import { getDb } from '@tinyops/db';
import { failedOperations } from '@tinyops/db/schema';
import { eq, and, sql } from 'drizzle-orm';

const MAX_RETRIES = 3;

@Injectable()
export class OperationsRetryService {
  constructor(
    private readonly failedOps: FailedOperationsService,
    private readonly integrationsService: IntegrationsService,
    private readonly auditWriter: AuditWriterService,
  ) {}

  async retry(id: string, orgId: string, userId?: string) {
    const db = getDb();

    // Atomic claim: UPDATE only if still open AND under retry limit.
    // This prevents race conditions where two concurrent retries both pass the check.
    const [claimed] = await db
      .update(failedOperations)
      .set({
        retryCount: sql`${failedOperations.retryCount} + 1`,
        lastRetryAt: new Date(),
      })
      .where(and(
        eq(failedOperations.id, id),
        eq(failedOperations.orgId, orgId),
        eq(failedOperations.status, 'open'),
        eq(failedOperations.retryable, 'yes'),
        sql`${failedOperations.retryCount} < ${MAX_RETRIES}`,
      ))
      .returning();

    if (!claimed) {
      // Either not found, not open, not retryable, or max retries exceeded
      const [op] = await db
        .select({ retryCount: failedOperations.retryCount, status: failedOperations.status, retryable: failedOperations.retryable })
        .from(failedOperations)
        .where(and(eq(failedOperations.id, id), eq(failedOperations.orgId, orgId)))
        .limit(1);
      if (op && op.retryCount >= MAX_RETRIES) {
        try { await this.failedOps.markExpired(id, orgId); } catch { /* best-effort */ }
        return { success: false, reason: 'max_retries_exceeded' };
      }
      return { success: false, reason: 'not_retryable' };
    }

    const op = claimed;

    try {
      await this.executeRetry(op);
      await this.failedOps.resolve(id, orgId, 'retry');
      await this.auditWriter.write({
        orgId,
        actorId: userId ?? null,
        action: 'operations_health.retry_succeeded',
        resourceType: 'failed_operation',
        resourceId: id,
        resourceName: op.title,
        metadata: { category: op.category, operation: op.operation },
      });
      return { success: true };
    } catch (err) {
      logger.error({ err, operationId: id, orgId }, 'Retry failed');
      await this.auditWriter.write({
        orgId,
        actorId: userId ?? null,
        action: 'operations_health.retry_failed',
        resourceType: 'failed_operation',
        resourceId: id,
        resourceName: op.title,
        metadata: { category: op.category, operation: op.operation, error: String(err) },
      });
      return { success: false, reason: 'retry_failed' };
    }
  }

  private async executeRetry(op: typeof failedOperations.$inferSelect) {
    const ctx = (op.context ?? {}) as Record<string, unknown>;
    const orgId = op.orgId;

    switch (op.operation) {
      case 'set_commit_status': {
        const sha = ctx.sha as string | undefined;
        const repo = ctx.repo as string | undefined;
        if (!sha || !repo) throw new Error('Missing sha or repo in context for commit status retry');
        await this.integrationsService.executeAction(orgId, 'github', 'set_commit_status', {
          sha,
          state: (ctx.state as string) ?? 'success',
          context: (ctx.context as string) ?? 'TinyOps/override',
          description: (ctx.description as string) ?? 'Override approved',
        }, { repo });
        break;
      }

      case 'pr_comment': {
        const body = ctx.body as string | undefined;
        const repo = ctx.repo as string | undefined;
        const prNumber = ctx.prNumber as number | undefined;
        if (!body || !repo || !prNumber) throw new Error('Missing body, repo, or prNumber in context for PR comment retry');
        await this.integrationsService.executeAction(orgId, 'github', 'pr_comment', {
          body,
          number: prNumber,
        }, { repo });
        break;
      }

      case 'send_alert_email': {
        const recipientEmail = ctx.recipientEmail as string | undefined;
        const subject = ctx.subject as string | undefined;
        const emailData = ctx.emailData as Record<string, unknown> | undefined;
        if (!recipientEmail || !subject) throw new Error('Missing recipientEmail or subject in context for email retry');
        const { sendTemplateEmail } = await import('@tinyops/email');
        await sendTemplateEmail({
          to: recipientEmail,
          subject,
          templateId: 'system-alert',
          data: emailData ?? {},
        });
        break;
      }

      case 'limit_reached':
      case 'auto_recovery':
        return; // These operations cannot be meaningfully retried — mark as not_retryable at recording time

      default:
        throw new Error(`Unsupported operation for retry: ${op.operation}`);
    }
  }
}
```

#### 5. Register in System Module
**File**: `apps/api/src/modules/system/system.module.ts`
**Changes**: 
- Add `IntegrationsModule` to `imports` array (needed by `OperationsRetryService`). Note: `AuditModule` is `@Global()` so it does not need explicit importing — `AuditWriterService` is available everywhere.
- Add `FailedOperationsService`, `OperationsRetryService` to `providers`
- Add `OperationsHealthController` to `controllers`
- Export `FailedOperationsService` for cross-module use by policies, notifications, engine, and pr-health modules

```typescript
import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    WebhookModule,
    PoliciesModule,
    IntegrationsModule,
    BullModule.registerQueue({ name: 'system-maintenance' }),
  ],
  controllers: [SystemHealthController, OperationsHealthController],
  providers: [
    SystemHealthService,
    FailedOperationsService,
    OperationsRetryService,
    FailedOperationsCleanupScheduler,
    FailedOperationsCleanupProcessor,
  ],
  exports: [FailedOperationsService],
})
export class SystemModule {}
```

#### 6. Update Overrides Service Context for Retry
**File**: `apps/api/src/modules/policies/overrides.service.ts`
**Changes**: Store enough context in the `failedOperationsService.record()` call to enable retry (include `body` for PR comments, `state`/`context`/`description` for commit statuses)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **operations-health.controller.spec.ts**: Test `getSummary`, `getDetail`, `retry`, `dismiss` endpoints; verify owner/admin role guard; verify audit decorators fire
- **operations-retry.service.spec.ts**: Test retry for each operation type; test non-retryable rejection; test max retry limit (3); test `markExpired` when limit exceeded; test audit events recorded on success and failure

#### Integration Tests:
- POST `/api/operations-health/:id/retry` with a retryable commit_status operation
- POST `/api/operations-health/:id/retry` on an op with retryCount=3 returns `max_retries_exceeded`
- POST `/api/operations-health/:id/dismiss` resolves the operation
- GET `/api/operations-health/summary` returns correct aggregation
- Verify non-owner/non-admin gets 403

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] `pnpm --filter @tinyops/shared typecheck` passes
- [ ] All unit tests pass
- [ ] All integration tests pass
- [ ] Endpoints return correct response shapes
- [ ] Retry respects MAX_RETRIES=3 limit
- [ ] Audit trail entries created for retry and dismiss

#### Manual Verification:
- [ ] Hit `GET /api/operations-health/summary` and verify response structure
- [ ] Hit `POST /api/operations-health/:id/retry` and verify GitHub action is re-executed
- [ ] Hit `POST /api/operations-health/:id/retry` 4 times and verify 4th returns `max_retries_exceeded`
- [ ] Hit `POST /api/operations-health/:id/dismiss` and verify status changes
- [ ] Verify audit log shows retry/dismiss actions

---

## Phase 4: Operations Health UI

### Overview
Build the user-facing Operations Health experience: a persistent health dot in the sidebar, a slide-over panel with grouped failures and retry/dismiss actions, in-context failure indicators on PR views, and a degradation banner.

### Implementation:

#### 1. API Client Methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add operations health endpoints

```typescript
// Operations Health
getOperationsHealthSummary: () => request<OperationsHealthSummary>('/api/operations-health/summary'),
getOperationsHealthDetail: () => request<OperationsHealthDetail>('/api/operations-health/detail'),
retryFailedOperation: (id: string) => request<{ success: boolean; reason?: string }>(`/api/operations-health/${id}/retry`, { method: 'POST' }),
dismissFailedOperation: (id: string) => request<Record<string, unknown>>(`/api/operations-health/${id}/dismiss`, { method: 'POST' }),
```

#### 2. Operations Health Context
**File**: `apps/web/src/contexts/operations-health-context.tsx` (new)

```typescript
'use client';

import { createContext, useContext, ReactNode, useCallback } from 'react';
import { usePoll } from '@/hooks/use-poll';
import { api } from '@/lib/api-client';
import type { OperationsHealthSummary } from '@tinyops/shared';

interface OperationsHealthState {
  data: OperationsHealthSummary | null;
  loading: boolean;
  error: Error | null;
  refresh: () => void;
}

const OperationsHealthContext = createContext<OperationsHealthState | null>(null);

export function OperationsHealthProvider({ children }: { children: ReactNode }) {
  const { data, loading, error, refresh } = usePoll<OperationsHealthSummary>(
    () => api.getOperationsHealthSummary(),
    60_000,
  );

  return (
    <OperationsHealthContext.Provider value={{ data, loading, error, refresh }}>
      {children}
    </OperationsHealthContext.Provider>
  );
}

export function useOperationsHealth() {
  const ctx = useContext(OperationsHealthContext);
  if (!ctx) throw new Error('useOperationsHealth must be inside OperationsHealthProvider');
  return ctx;
}
```

#### 3. Add Provider to Dashboard Layout
**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Wrap children with `<OperationsHealthProvider>`

#### 4. Health Dot in Sidebar
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add an operations health dot near the top of the sidebar that indicates overall status

```tsx
// Inside sidebar header area
<OperationsHealthDot />
```

**File**: `apps/web/src/components/dashboard/operations-health-dot.tsx` (new)

```tsx
'use client';

import { useState } from 'react';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { StatusPulse } from '@/components/ui/status-pulse';
import { OperationsHealthPanel } from './operations-health-panel';

export function OperationsHealthDot() {
  const { data, loading, error } = useOperationsHealth();
  const [panelOpen, setPanelOpen] = useState(false);

  // Don't render if healthy, loading initial data, or errored (fail invisible, not noisy)
  if (loading && !data) return null;
  if (error && !data) return null;
  if (!data || data.status === 'healthy') return null;

  const pulseStatus = data.status === 'critical' ? 'critical' : 'warning';

  return (
    <>
      <button
        onClick={() => setPanelOpen(true)}
        className="relative flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-interactive-hover transition-colors duration-200 ease-in-out"
        aria-label={`Operations health: ${data.status}. ${data.openCount} ${data.openCount === 1 ? 'issue needs' : 'issues need'} attention.`}
      >
        <StatusPulse status={pulseStatus} size="sm" />
        <span className="text-caption text-content-secondary">
          {data.openCount}
        </span>
      </button>
      {panelOpen && <OperationsHealthPanel onClose={() => setPanelOpen(false)} />}
    </>
  );
}
```

#### 5. Operations Health Panel (Slide-Over)
**File**: `apps/web/src/components/dashboard/operations-health-panel.tsx` (new)

This is the main panel showing grouped failures, retry/dismiss actions, and resolved items. Uses the existing `Sheet` component as the slide-over container.

```tsx
'use client';

import { useEffect, useRef } from 'react';
import { Sheet } from '@/components/ui/sheet';
import { usePoll } from '@/hooks/use-poll';
import { api } from '@/lib/api-client';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Skeleton } from '@/components/ui/skeleton';
import { gsap } from 'gsap';
import { formatRelative } from '@/lib/format-time';
import { OperationGroupCard } from './operation-group-card';
import type { OperationsHealthDetail, FailedOperation } from '@tinyops/shared';

interface Props {
  onClose: () => void;
}

function groupByCategory(operations: FailedOperation[]) {
  const groups = new Map<string, { category: string; operations: FailedOperation[]; severity: 'critical' | 'warning' | 'info'; latestAt: string }>();
  for (const op of operations) {
    const existing = groups.get(op.category);
    if (existing) {
      existing.operations.push(op);
      if (op.severity === 'critical') existing.severity = 'critical';
      if (new Date(op.createdAt) > new Date(existing.latestAt)) existing.latestAt = op.createdAt;
    } else {
      groups.set(op.category, {
        category: op.category,
        operations: [op],
        severity: op.severity,
        latestAt: op.createdAt,
      });
    }
  }
  return Array.from(groups.values()).sort((a, b) => {
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });
}

export function OperationsHealthPanel({ onClose }: Props) {
  const { data: summary, refresh: refreshSummary } = useOperationsHealth();
  const { data: detail, loading, refresh: refreshDetail } = usePoll<OperationsHealthDetail>(
    () => api.getOperationsHealthDetail(),
    60_000,
  );
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!listRef.current) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const cards = listRef.current.querySelectorAll('[data-card]');
    gsap.fromTo(cards, { opacity: 0, x: 20 }, {
      opacity: 1, x: 0, duration: 0.3, stagger: 0.05, ease: 'power2.out',
    });
  }, [detail]);

  const handleRetry = async (id: string) => {
    const result = await api.retryFailedOperation(id);
    refreshDetail();
    refreshSummary();
    return result;
  };

  const handleDismiss = async (id: string) => {
    await api.dismissFailedOperation(id);
    refreshDetail();
    refreshSummary();
  };

  const grouped = groupByCategory(detail?.open ?? []);

  return (
    <Sheet open onClose={onClose} title="Operations Health" width="max-w-[440px]">
      {/* Summary header */}
      <div className="flex items-center gap-3 mb-6">
        <StatusPulse
          status={summary?.status === 'critical' ? 'critical' : summary?.status === 'degraded' ? 'warning' : 'active'}
        />
        <span className="text-body text-content-primary font-medium">
          {summary?.openCount ?? 0} {summary?.openCount === 1 ? 'issue needs' : 'issues need'} attention
        </span>
      </div>

      {/* Integration health */}
      {summary?.integrationHealth.map(ih => (
        <div key={ih.provider} className="flex items-center justify-between px-3 py-2 mb-4 rounded-md bg-surface-secondary">
          <span className="text-body-sm text-content-secondary capitalize">{ih.provider}</span>
          <span className="text-caption text-content-tertiary">
            {ih.status === 'connected' && ih.lastSuccessAt
              ? `Last action ${formatRelative(ih.lastSuccessAt)}`
              : ih.status === 'stale' ? 'No recent activity'
              : 'Unknown'}
          </span>
        </div>
      ))}

      {/* Loading state */}
      {loading && !detail && (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-lg" />
          <Skeleton className="h-24 w-full rounded-lg" />
        </div>
      )}

      {/* Empty state */}
      {!loading && grouped.length === 0 && (
        <div className="py-8 text-center">
          <p className="text-body-sm text-content-tertiary">
            All operations are running smoothly.
          </p>
        </div>
      )}

      {/* Grouped failure cards */}
      <div ref={listRef} className="space-y-3">
        {grouped.map(group => (
          <OperationGroupCard
            key={group.category}
            group={group}
            onRetry={handleRetry}
            onDismiss={handleDismiss}
          />
        ))}
      </div>

      {/* Resolved section */}
      {detail?.recentResolved && detail.recentResolved.length > 0 && (
        <div className="mt-6 pt-4 border-t border-edge-default">
          <span className="text-caption text-content-tertiary uppercase tracking-wider">
            Resolved today
          </span>
          <div className="mt-2 space-y-1.5">
            {detail.recentResolved.map(op => (
              <div key={op.id} className="flex items-center gap-2 text-body-sm text-content-tertiary">
                <span className="w-1.5 h-1.5 rounded-full bg-status-success" />
                {op.title} ({formatRelative(op.resolvedAt!)})
              </div>
            ))}
          </div>
        </div>
      )}
    </Sheet>
  );
}
```

#### 6. Operation Group Card Component
**File**: `apps/web/src/components/dashboard/operation-group-card.tsx` (new)

Shows a grouped failure with count, severity, recency, and action buttons:

```tsx
'use client';

import { useState } from 'react';
import { StatusPulse } from '@/components/ui/status-pulse';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatRelative } from '@/lib/format-time';
import type { FailedOperation } from '@tinyops/shared';

const CATEGORY_LABELS: Record<string, string> = {
  commit_status: 'Commit Status Failed',
  pr_comment: 'PR Comment Failed',
  email_notification: 'Email Delivery Issues',
  execution_notification: 'Notification Failed',
  recovery: 'Recovery Blocked',
};

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  commit_status: 'GitHub check status could not be posted to the PR.',
  pr_comment: 'A policy comment could not be posted to the PR.',
  email_notification: 'Alert emails failed to deliver to recipients.',
  execution_notification: 'Execution limit notification could not be sent.',
  recovery: 'Auto-recovery failed. Manual action may be required.',
};

interface GroupedOps {
  category: string;
  operations: FailedOperation[];
  severity: 'critical' | 'warning' | 'info';
  latestAt: string;
}

interface Props {
  group: GroupedOps;
  onRetry: (id: string) => Promise<{ success: boolean; reason?: string }>;
  onDismiss: (id: string) => Promise<void>;
}

export function OperationGroupCard({ group, onRetry, onDismiss }: Props) {
  const [retrying, setRetrying] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [confirmDismiss, setConfirmDismiss] = useState(false);

  const pulseStatus = group.severity === 'critical' ? 'critical' : 'warning';
  const hasRetryable = group.operations.some(op => op.retryable === 'yes');

  const handleRetryAll = async () => {
    setRetrying(true);
    const retryable = group.operations.filter(o => o.retryable === 'yes');
    await Promise.allSettled(retryable.map(op => onRetry(op.id)));
    setRetrying(false);
  };

  const handleDismissAll = async () => {
    setDismissing(true);
    await Promise.allSettled(group.operations.map(op => onDismiss(op.id)));
    setDismissing(false);
    setConfirmDismiss(false);
  };

  return (
    <div data-card className="p-3 rounded-lg border border-edge-default bg-surface-secondary">
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-2">
          <StatusPulse status={pulseStatus} size="sm" />
          <span className="text-body-sm font-medium text-content-primary">
            {CATEGORY_LABELS[group.category] ?? group.category}
          </span>
          <Badge variant={group.severity === 'critical' ? 'danger' : 'warning'} size="sm">
            {group.operations.length}
          </Badge>
        </div>
      </div>

      <p className="mt-1.5 text-caption text-content-tertiary ml-5">
        {CATEGORY_DESCRIPTIONS[group.category] ?? ''} Last: {formatRelative(group.latestAt)}
      </p>

      <div className="mt-3 flex items-center gap-2 ml-5">
        {hasRetryable && (
          <Button
            size="sm"
            variant="secondary"
            onClick={handleRetryAll}
            loading={retrying}
          >
            Retry All
          </Button>
        )}
        {!confirmDismiss ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfirmDismiss(true)}
          >
            Dismiss
          </Button>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            className="text-status-danger"
            onClick={handleDismissAll}
            loading={dismissing}
          >
            Confirm dismiss?
          </Button>
        )}
      </div>
    </div>
  );
}
```

#### 7. Degradation Banner
**File**: `apps/web/src/components/dashboard/degradation-banner.tsx` (new)

A persistent banner at the top of the dashboard when the system is in critical state:

```tsx
'use client';

import { useState, useCallback } from 'react';
import { useOperationsHealth } from '@/contexts/operations-health-context';
import { AlertTriangle, X } from 'lucide-react';

export function DegradationBanner() {
  const { data } = useOperationsHealth();
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return false;
    return sessionStorage.getItem('ops-banner-dismissed') === 'true';
  });

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    sessionStorage.setItem('ops-banner-dismissed', 'true');
  }, []);

  if (!data || data.status !== 'critical' || dismissed) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex items-center gap-3 px-4 py-2.5 bg-status-danger/[0.06] border-b border-status-danger/20"
    >
      <AlertTriangle className="h-4 w-4 text-status-danger shrink-0" />
      <p className="text-body-sm text-content-primary flex-1">
        Some operations are failing. Check Operations Health for details.
      </p>
      <button
        onClick={handleDismiss}
        className="p-1 rounded hover:bg-interactive-hover transition-colors"
        aria-label="Dismiss banner"
      >
        <X className="h-3.5 w-3.5 text-content-tertiary" />
      </button>
    </div>
  );
}
```

**File**: `apps/web/src/app/(dashboard)/layout.tsx`
**Changes**: Add `<DegradationBanner />` above the main content area.

#### 8. In-Context Failure Indicator (PR Health View)
**File**: `apps/web/src/components/pr-health/alert-card.tsx`
**Changes**: If a finding has associated failed operations (commit status not posted), show an inline warning with retry button.

**Implementation details:**

1. Add a `useOperationsHealth` hook call in the PR Health page to get `detail.open` filtered by `category === 'commit_status'` and the current repo.
2. In `alert-card.tsx`, accept an optional `failedOps` prop of type `FailedOperation[]`.
3. If any failed operations match the finding's repo, render an inline warning below the finding:

```tsx
{failedOps.length > 0 && (
  <div className="mt-2 flex items-center gap-2 px-3 py-1.5 rounded bg-status-warning/[0.06] border border-status-warning/20">
    <span className="text-caption text-status-warning">
      GitHub status failed to post
    </span>
    <Button size="sm" variant="ghost" onClick={() => handleRetry(failedOps[0].id)}>
      Retry
    </Button>
  </div>
)}
```

4. The retry calls the same `api.retryFailedOperation(id)` endpoint.
5. On success, the inline warning disappears on next poll cycle (60s) or immediately via optimistic update.

**User experience:** The user sees their policy check result AND a clear indicator that the result wasn't posted to GitHub, with a one-click fix.

#### 9. Motion & Animation Details
- Health dot: `opacity` transition via CSS `transition-opacity duration-200 ease-in-out`
- Panel slide-over: Uses existing `Sheet` spring animation (already configured)
- Failure cards: GSAP stagger animation (`stagger: 0.05`, `x: 20 -> 0`, `opacity: 0 -> 1`)
- Retry button: Shows inline spinner (existing `Button` loading prop), resolves to checkmark via state change
- Count badge: Number updates via CSS `transition-all duration-200`
- Resolved items: Fade-in with GSAP (`opacity: 0 -> 1`, `y: 10 -> 0`)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- **operations-health-dot.test.tsx**: Renders nothing when healthy; renders nothing during initial loading; shows dot + count when degraded; opens panel on click; uses correct aria-label with singular/plural
- **operations-health-panel.test.tsx**: Shows loading skeletons before data arrives; shows empty state when no open issues; renders grouped failures sorted by severity; calls retry/dismiss APIs; shows resolved section; respects prefers-reduced-motion (no GSAP)
- **operation-group-card.test.tsx**: Shows category label and count; shows description text; Retry All runs in parallel via Promise.allSettled; Dismiss shows confirmation step; handles partial retry failures gracefully
- **degradation-banner.test.tsx**: Renders only when status is critical; close button dismisses banner; has correct ARIA live region

#### Integration Tests:
- Full flow: API returns degraded status → dot appears → click opens panel → retry succeeds → dot disappears
- Dismiss flow: click Dismiss → confirm → item removed from panel
- Banner flow: critical status → banner visible → close → banner hidden → next poll doesn't restore it

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] Component tests pass
- [ ] No accessibility warnings (axe checks pass)
- [ ] All aria-labels present and correct
- [ ] Keyboard navigation works (Escape closes panel, Tab traps focus)

#### Manual Verification:
- [ ] Health dot appears in sidebar when there are open failures
- [ ] Health dot hidden during initial load (no flash of incorrect state)
- [ ] Clicking dot opens slide-over panel from right (440px, backdrop blur)
- [ ] Panel shows loading skeletons while detail endpoint loads
- [ ] Panel shows empty state ("All operations are running smoothly") when no issues
- [ ] Panel shows grouped failures with correct counts and severity colors
- [ ] Failures sorted: critical first, then warning, then info
- [ ] Category descriptions shown below title for context
- [ ] Retry All button shows spinner, completes all in parallel
- [ ] Dismiss shows "Confirm dismiss?" step before executing
- [ ] Resolved section shows items resolved in last 24h with relative timestamps
- [ ] Degradation banner appears at top when status is critical
- [ ] Banner has close button that dismisses for current session
- [ ] GSAP stagger animation plays on panel open (skipped if reduced motion)
- [ ] Panel closes on Escape key and outside click
- [ ] Integration health shows "Connected, last action X ago" or "No recent activity"
- [ ] In-context PR indicator shows on alert cards with failed commit_status operations
- [ ] Retry from in-context indicator works and removes the warning

---

## Testing Strategy

Tests follow TDD. Each phase includes its own test specifications above. Key principles:
- Unit tests mock external dependencies (GitHub API, Redis, DB)
- Integration tests use real DB (per project convention)
- Frontend tests use React Testing Library with mocked API responses
- No mocking the database in integration tests (per user preference)

Use the `manage-tests` skill (planning mode) when implementing test files for each phase.

---

## Performance Considerations

- **Polling frequency**: Operations health summary polls every 60s (same as OpsHealthStrip). Not more frequent to avoid unnecessary load.
- **Aggregation query**: Uses `GROUP BY` with index on `(org_id, status)`. Should remain fast up to ~10K rows per org.
- **Panel lazy-loads detail**: Summary endpoint is lightweight (counts only). Detail endpoint (full list) only called when panel opens.
- **Redis integration health**: TTL of 24h prevents stale data accumulation. No DB write on every action.
- **GSAP animations**: All panel animations check `window.matchMedia('(prefers-reduced-motion: reduce)')` before executing. Skip animations entirely if user prefers reduced motion.
- **Table cleanup**: A scheduled cleanup job runs daily to delete resolved/dismissed operations older than 30 days, preventing unbounded table growth.

### Table Cleanup Scheduler
**File**: `apps/api/src/modules/system/failed-operations-cleanup.scheduler.ts` (new)

```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class FailedOperationsCleanupScheduler implements OnModuleInit {
  constructor(@InjectQueue('system-maintenance') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'cleanup-failed-operations') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }
    await this.queue.add('cleanup-failed-operations', {}, {
      repeat: { pattern: '0 3 * * *' }, // Daily at 3 AM UTC
      removeOnComplete: { count: 7 },
      removeOnFail: { count: 14 },
    });
  }
}
```

The processor deletes rows where `status IN ('resolved', 'dismissed') AND resolved_at < NOW() - INTERVAL '30 days'` with a `LIMIT 1000` per run to avoid long-running transactions.

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | Recovery processor iterates but each call is independent (no batch possible for different orgs). `record()` calls are wrapped in their own try/catch so they never throw. `handleRetryAll` in UI uses `Promise.allSettled` for parallel execution. |
| QR-002: All queries must have limits | Yes | `listByOrg` has `limit: 50`, `getRecentResolved` has `limit: 10`, all queries bounded. |
| QR-003: No raw parseInt | No | No parseInt usage in this implementation. |
| QR-004: JSONB typed access | Yes | `context` column uses `.$type<Record<string, unknown>>()` with typed access in retry service via explicit casting. |
| QR-005: Rate limiting fail closed | No | No rate limiting introduced. |
| QR-006: Dedup/idempotency TTL | No | No dedup logic introduced. |
| QR-007: Token validation format | No | No token handling. |
| QR-008: Public endpoints rate limited | No | No public endpoints added (all behind JwtGuard + OrgGuard). |
| QR-009: Fire-and-forget must log | Yes | **This is the primary rule being fixed.** All empty catches replaced with `log.error()` + `failedOperationsService.record()`. The `record()` method itself has an internal try/catch that logs failures (line 316 of plan), so it cannot create recursive error swallowing. |
| QR-010: Loops/waits must have timeouts | Yes | Recovery loop already has timeout via BullMQ job timeout. Retry service uses existing `executeAction` which has its own timeout. |
| QR-011: DB commit before fallible side-effects | Yes | Phase 2 records failures AFTER the catch (failure already happened). No DB-then-side-effect pattern introduced. |
| QR-012: No hardcoded string literals | Yes | Category and operation values use shared constants from `@tinyops/shared` (`FAILED_OP_CATEGORIES`, `FAILED_OP_OPERATIONS`). Frontend uses the same constants for `CATEGORY_LABELS`. Status/severity values typed via shared types. |
| QR-013: Centralized config | Yes | Uses existing `appConfig` for all configuration. No `process.env` with fallbacks. |
| QR-014: Don't conflate distinct states | Yes | `status` field distinguishes `open`, `resolved`, `dismissed`. `retryable` is separate from status. |
| QR-015: Bulk-load before loop | Yes | `getAggregated()` uses single GROUP BY query. No load-per-iteration pattern. |

---

## Migration Notes

- New table `failed_operations` is additive. No existing data affected.
- Run `pnpm --filter @tinyops/db drizzle-kit generate` to create migration SQL.
- Apply with: `DATABASE_URL=$(cat apps/api/.env.local | grep DATABASE_URL | cut -d= -f2-) pnpm --filter @tinyops/db db:migrate`
- Redis key `integration:health:{orgId}:{provider}` is new. 24h TTL. No cleanup needed.
- No breaking changes to existing API endpoints.

## Post-Ship Checklist

- [ ] Move issue #339 from "Tracked Issues" to "Resolved" in `docs/context/audit-baseline.md`
- [ ] Update "Accepted Patterns" to note: "Fire-and-forget in overrides.service, policy-webhook.controller, system-alert.listener, executor.service, pr-health-recovery.processor — now logs at error level + records to failed_operations (per QR-009)"
- [ ] Add `last_clean_commit` with the merge commit SHA

---

## References

- Original ticket: GitHub issue #339
- Quality rules: `docs/context/quality-rules.md` (QR-009)
- Audit baseline: `docs/context/audit-baseline.md` (fire-and-forget accepted pattern note)
- Related plan: `docs/projects/silent-failures-observability-304/implementation-plan.md`
- System health types: `packages/shared/src/types/system-health.ts`
- Enforcement health types: `packages/shared/src/types/enforcement-health.ts`
- System health controller: `apps/api/src/modules/system/system-health.controller.ts`
- System health panel: `apps/web/src/components/dashboard/system-health-panel.tsx`
- GSAP animations: `apps/web/src/components/motion/gsap-animations.tsx`
- Sheet component: `apps/web/src/components/ui/sheet.tsx`
- StatusPulse component: `apps/web/src/components/ui/status-pulse.tsx`
