## AI Context Summary

- **Purpose**: Fix remaining unbounded queries (QR-002 violations) across PR Health, Policies, Export, Schedules, Approvals, and Packs modules
- **Use When**: Implementing issue #336 fixes for memory safety and scalability
- **Key Components**: pr-health.service.ts, policies.service.ts, export.processor.ts, freeze-window.service.ts, approvals.service.ts, packs.service.ts, PR Health frontend page, export-card.tsx
- **Critical Dependencies**: Drizzle ORM, PostgreSQL, BullMQ export worker, existing pagination components
- **Common Patterns**: Offset-based batching (from #301), COUNT queries for totals, truncation flags in manifest, "Load more" UI pattern (from audit log)
- **Related Files**: docs/projects/unbounded-queries-301/implementation-plan.md, docs/context/quality-rules.md (QR-002)

# Fix Unbounded Queries Across Multiple Modules (#336) — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for phases 1-4

## Overview

Issue #301 fixed unbounded queries in analytics, usage-limit, and PR health digest. This plan addresses the **remaining** QR-002 violations discovered in a deep backend audit: 10 unbounded queries across 6 services, plus frontend changes for pagination and truncation visibility. The export processor's `collectApprovals` is the highest-risk item (single-concurrency BullMQ worker, shared across all orgs — OOM here is platform-wide).

All review findings (business, UX, consumer) are addressed. Nothing is deferred.

## Current State Analysis

### Key Discoveries:

- **pr-health.service.ts:959-966** — `getActiveFindings(orgId, repo)` returns ALL active findings with no limit. Rendered in UI as flat list.
- **pr-health.service.ts:950-957** — `getSnoozedFindings(orgId)` returns ALL snoozed findings for an org with no limit.
- **pr-health.service.ts:892-924** — `getHealthScore(orgId, repo)` executes TWO unbounded queries: one to fetch all active findings (for counting by rule type), one to fetch all findings (for totalPrs distinct count). Both should be SQL COUNT/aggregation queries.
- **pr-health.service.ts:796-811** — `getDegradedOrgs()` returns all degraded orgs with no limit.
- **policies.service.ts:159-171** — `findByOrgAndRepo(orgId, repo)` returns all active policies for a repo. Called in enforcement hot path (webhooks). Safety-critical — must NOT silently skip policies.
- **export.processor.ts:264-285** — `collectRules(orgId)` fetches all rules unbounded. Same file already has `BATCH_SIZE = 1000` and batching for audit logs/executions.
- **export.processor.ts:367-381** — `collectTeam(orgId)` fetches all org members unbounded (join).
- **export.processor.ts:383-398** — `collectIntegrations(orgId)` fetches all integrations unbounded.
- **export.processor.ts:443-464** — `collectApprovals(orgId)` has TWO unbounded queries: all approvals + all responses via nested SELECT. Highest OOM risk.
- **freeze-window.service.ts:55-67** — `findByOrg(orgId)` returns all windows. `MAX_WINDOWS_PER_ORG = 50` exists at app layer but query doesn't enforce.
- **approvals.service.ts:677-738** — `sendExpiryReminders()` cron queries ALL pending approvals cross-org, then loops with N+1 `recipientResolver.resolve()` calls.
- **packs.service.ts:113-121** — `getPackRules(orgId, packId)` returns all rules for a pack. Naturally bounded (<10 per pack) but needs QR-002 compliance.

### Existing Patterns (from #301):
- Offset pagination: `while (true) { ... .limit(PAGE_SIZE).offset(offset); if (batch.length < PAGE_SIZE) break; }`
- Truncation with overflow count: `.limit(N)` then conditional `COUNT(*)` if limit was hit
- Batched sends: `Promise.allSettled()` in chunks of 10
- Application-level timeout: `withQueryTimeout()` from `db-utils.ts`

### Frontend State:
- PR Health page fetches ALL findings in a single call, renders flat list with `AlertCard` components
- Audit Log page has a working "Load more" pattern: pageSize=25, appends results, shows "Load more" button when `hasMore`
- Policies page has full server-side pagination with `<Pagination>` and `<PaginatedContent>` components
- Export card has progress polling, status states, and color-coded sections — truncation warning fits naturally in the "ready" state

## What We're NOT Doing

- No full server-side pagination UI for PR Health findings (overkill for this fix — "Load more" is sufficient)
- No changes to `findByOrg` freeze windows beyond adding `.limit(50)` (already hard-capped at business logic layer)
- No changes to existing paginated endpoints (policies `findAll`, approvals `listByOrg`)
- No database migrations (no new indexes needed — queries are already filtering on indexed columns)
- No changes to the export file format or download mechanism

## Implementation Approach

**Strategy**: Fix backend queries first (safety), then add frontend pagination/visibility. Each phase is independently shippable.

1. **Phase 1** — Backend: Export processor batching + manifest truncation (P0 — highest OOM risk)
2. **Phase 2** — Backend: Cron job limiting + PR Health score refactor (P0/P1)
3. **Phase 3** — Backend: Remaining service query limits (P1/P2)
4. **Phase 4** — Frontend: PR Health "Load more" + export truncation warning (P2)

---

## Phase 1: Export Processor Batching & Manifest Truncation

### Overview
The export processor runs in a single-concurrency BullMQ worker shared across all orgs. An OOM crash here blocks all pending exports platform-wide. This phase adds batching to the 4 unbounded collectors and truncation transparency to the manifest.

### Implementation:

#### 1. Add `inArray` import, batch constants, and truncation tracking
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Add `inArray` to the drizzle-orm import (line 24), add constants, and add a truncation tracking type.

```typescript
// Update import on line 24:
import { eq, and, desc, gte, sql, ne, inArray } from 'drizzle-orm';

// Add after BATCH_SIZE constant (line 33):
const EXPORT_BATCH_SIZE = 10_000;
const EXPORT_TEAM_LIMIT = 10_000;
const EXPORT_INTEGRATIONS_LIMIT = 1_000;

interface TruncationInfo {
  section: string;
  exported: number;
  total: number;
}
```

#### 2. Refactor `collectRules` with limit and truncation detection
**File**: `apps/api/src/modules/export/export.processor.ts` (lines 264-285)
**Changes**: Add `.limit(EXPORT_BATCH_SIZE)` with truncation detection. A single query with limit is sufficient — orgs are unlikely to have >10,000 rules, and if they do, the manifest notes it.

```typescript
private async collectRules(orgId: string): Promise<{ files: Array<{ name: string; content: string }>; count: number; truncation?: TruncationInfo }> {
  const db = getDb();
  const rows = await db
    .select({
      id: rules.id,
      name: rules.name,
      description: rules.description,
      yamlSource: rules.yamlSource,
      enabled: rules.enabled,
      mode: rules.mode,
      triggerType: rules.triggerType,
      triggerConfig: rules.triggerConfig,
      conditionConfig: rules.conditionConfig,
      actionConfig: rules.actionConfig,
      createdAt: rules.createdAt,
      updatedAt: rules.updatedAt,
    })
    .from(rules)
    .where(eq(rules.orgId, orgId))
    .orderBy(rules.createdAt)
    .limit(EXPORT_BATCH_SIZE);

  let truncation: TruncationInfo | undefined;
  if (rows.length === EXPORT_BATCH_SIZE) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(rules)
      .where(eq(rules.orgId, orgId));
    if (count > EXPORT_BATCH_SIZE) {
      truncation = { section: 'rules', exported: EXPORT_BATCH_SIZE, total: count };
    }
  }

  return { files: [{ name: 'rules/rules.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
}
```

#### 3. Refactor `collectTeam` with limit
**File**: `apps/api/src/modules/export/export.processor.ts` (lines 367-381)
**Changes**: Add `.limit(EXPORT_TEAM_LIMIT)` and truncation detection.

```typescript
private async collectTeam(orgId: string): Promise<{ files: Array<{ name: string; content: string }>; count: number; truncation?: TruncationInfo }> {
  const db = getDb();
  const rows = await db
    .select({
      name: users.name,
      email: users.email,
      role: orgMembers.role,
      joinedAt: orgMembers.createdAt,
    })
    .from(orgMembers)
    .innerJoin(users, eq(orgMembers.userId, users.id))
    .where(eq(orgMembers.orgId, orgId))
    .orderBy(orgMembers.createdAt)
    .limit(EXPORT_TEAM_LIMIT);

  let truncation: TruncationInfo | undefined;
  if (rows.length === EXPORT_TEAM_LIMIT) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(orgMembers)
      .where(eq(orgMembers.orgId, orgId));
    if (count > EXPORT_TEAM_LIMIT) {
      truncation = { section: 'team', exported: EXPORT_TEAM_LIMIT, total: count };
    }
  }

  return { files: [{ name: 'team/members.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
}
```

#### 4. Refactor `collectIntegrations` with limit
**File**: `apps/api/src/modules/export/export.processor.ts` (lines 383-398)
**Changes**: Add `.limit(EXPORT_INTEGRATIONS_LIMIT)`.

```typescript
private async collectIntegrations(orgId: string): Promise<{ files: Array<{ name: string; content: string }>; count: number; truncation?: TruncationInfo }> {
  const db = getDb();
  const rows = await db
    .select({
      id: integrations.id,
      provider: integrations.provider,
      status: integrations.status,
      config: integrations.config,
      createdAt: integrations.createdAt,
      updatedAt: integrations.updatedAt,
    })
    .from(integrations)
    .where(eq(integrations.orgId, orgId))
    .orderBy(integrations.createdAt)
    .limit(EXPORT_INTEGRATIONS_LIMIT);

  let truncation: TruncationInfo | undefined;
  if (rows.length === EXPORT_INTEGRATIONS_LIMIT) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(integrations)
      .where(eq(integrations.orgId, orgId));
    if (count > EXPORT_INTEGRATIONS_LIMIT) {
      truncation = { section: 'integrations', exported: EXPORT_INTEGRATIONS_LIMIT, total: count };
    }
  }

  return { files: [{ name: 'integrations/integrations.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
}
```

#### 5. Refactor `collectApprovals` with limit + batched responses (CRITICAL)
**File**: `apps/api/src/modules/export/export.processor.ts` (lines 443-464)
**Changes**: Add `.limit(EXPORT_BATCH_SIZE)` to approvals query with truncation detection. Replace the unbounded nested SELECT for responses with batched `inArray` queries (1000 IDs per batch to avoid SQL parameter limits). This is the highest-risk function — two unbounded queries that can OOM the single-concurrency export worker.

```typescript
private async collectApprovals(orgId: string): Promise<{ files: Array<{ name: string; content: string }>; count: number; truncation?: TruncationInfo }> {
  const db = getDb();

  const allApprovals = await db
    .select()
    .from(approvals)
    .where(eq(approvals.orgId, orgId))
    .orderBy(approvals.createdAt)
    .limit(EXPORT_BATCH_SIZE);

  let truncation: TruncationInfo | undefined;
  if (allApprovals.length === EXPORT_BATCH_SIZE) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(approvals)
      .where(eq(approvals.orgId, orgId));
    if (count > EXPORT_BATCH_SIZE) {
      truncation = { section: 'approvals', exported: EXPORT_BATCH_SIZE, total: count };
    }
  }

  // Batch responses using collected approval IDs (1000 per batch to stay within SQL param limits)
  const approvalIds = allApprovals.map((a) => a.id);
  const allResponses: typeof approvalResponses.$inferSelect[] = [];

  for (let i = 0; i < approvalIds.length; i += 1000) {
    const batchIds = approvalIds.slice(i, i + 1000);
    const responseBatch = await db
      .select()
      .from(approvalResponses)
      .where(inArray(approvalResponses.approvalId, batchIds));
    allResponses.push(...responseBatch);
  }

  return {
    files: [
      { name: 'approvals/approvals.json', content: JSON.stringify(allApprovals, null, 2) },
      { name: 'approvals/responses.json', content: JSON.stringify(allResponses, null, 2) },
    ],
    count: allApprovals.length,
    truncation,
  };
}
```

#### 6. Add `collectFreezeWindows` limit
**File**: `apps/api/src/modules/export/export.processor.ts` (lines 478-486)
**Changes**: Add `.limit(EXPORT_BATCH_SIZE)` to the direct query. This collector performs its own query (does not delegate to `freeze-window.service.findByOrg`).

```typescript
private async collectFreezeWindows(orgId: string): Promise<{ files: Array<{ name: string; content: string }>; count: number; truncation?: TruncationInfo }> {
  const db = getDb();
  const rows = await db
    .select()
    .from(freezeWindows)
    .where(eq(freezeWindows.orgId, orgId))
    .orderBy(desc(freezeWindows.createdAt))
    .limit(EXPORT_BATCH_SIZE);

  let truncation: TruncationInfo | undefined;
  if (rows.length === EXPORT_BATCH_SIZE) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(freezeWindows)
      .where(eq(freezeWindows.orgId, orgId));
    if (count > EXPORT_BATCH_SIZE) {
      truncation = { section: 'freeze-windows', exported: EXPORT_BATCH_SIZE, total: count };
    }
  }

  return { files: [{ name: 'freeze-windows/freeze-windows.json', content: JSON.stringify(rows, null, 2) }], count: rows.length, truncation };
}
```

#### 7. Add `collectPolicies` limit guard
**File**: `apps/api/src/modules/export/export.processor.ts` (lines 420-441)
**Changes**: The `policyRows` query (line 422-424) is unbounded. Add `.limit(EXPORT_BATCH_SIZE)` and truncation detection. Note: `evalRows` already has `.limit(10000)`.

```typescript
private async collectPolicies(orgId: string): Promise<{ files: Array<{ name: string; content: string }>; count: number; truncation?: TruncationInfo }> {
  const db = getDb();
  const policyRows = await db
    .select()
    .from(policies)
    .where(eq(policies.orgId, orgId))
    .orderBy(policies.createdAt)
    .limit(EXPORT_BATCH_SIZE);

  let truncation: TruncationInfo | undefined;
  if (policyRows.length === EXPORT_BATCH_SIZE) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(policies)
      .where(eq(policies.orgId, orgId));
    if (count > EXPORT_BATCH_SIZE) {
      truncation = { section: 'policies', exported: EXPORT_BATCH_SIZE, total: count };
    }
  }

  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
  const evalRows = await db
    .select()
    .from(policyEvaluations)
    .where(and(eq(policyEvaluations.orgId, orgId), gte(policyEvaluations.evaluatedAt, ninetyDaysAgo)))
    .limit(10000);

  return {
    files: [
      { name: 'policies/policies.json', content: JSON.stringify(policyRows, null, 2) },
      { name: 'policies/evaluations.json', content: JSON.stringify(evalRows, null, 2) },
    ],
    count: policyRows.length,
    truncation,
  };
}
```

#### 8. Update manifest generation with truncation notes
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: Collect all `TruncationInfo` from collectors and write them into the manifest JSON and README.

```typescript
// In the main export orchestration method, after all collectors run:
const truncations: TruncationInfo[] = [
  rulesResult.truncation,
  teamResult.truncation,
  integrationsResult.truncation,
  approvalsResult.truncation,
  // ... other collectors
].filter(Boolean) as TruncationInfo[];

// Add to manifest:
manifest.truncations = truncations.length > 0 ? truncations : undefined;
manifest.complete = truncations.length === 0;

// Add to README content:
if (truncations.length > 0) {
  readmeContent += '\n\n## Data Limitations\n\n';
  readmeContent += 'The following sections were truncated due to volume:\n\n';
  for (const t of truncations) {
    readmeContent += `- **${t.section}**: Exported ${t.exported.toLocaleString()} of ${t.total.toLocaleString()} total records\n`;
  }
  readmeContent += '\nContact support for a full data export if needed.\n';
}
```

#### 9. Update export status endpoint response
**File**: `apps/api/src/modules/export/export.controller.ts` (or wherever status is returned)
**Changes**: Include `truncated: boolean` and `truncations: TruncationInfo[]` in the status response when export is complete.

```typescript
// In the status response for completed exports:
{
  status: 'completed',
  // ... existing fields ...
  truncated: manifest.truncations?.length > 0,
  truncations: manifest.truncations ?? [],
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `collectRules`: Verify batching triggers at EXPORT_BATCH_SIZE, truncation info returned correctly
- `collectApprovals`: Verify responses are fetched in batches of 1000 IDs, truncation detected
- `collectTeam`: Verify limit applied and truncation detected when count exceeds limit
- `collectIntegrations`: Verify limit applied
- Manifest generation: Verify truncation notes appear in README when truncations exist, absent when none

#### Integration Tests:
- Export job with >10,000 approvals: Verify job completes without OOM, manifest shows truncation
- Export job with small org: Verify no truncation notes, `complete: true` in manifest

### Success Criteria:

#### Automated Verification:
- [ ] All export collector tests pass
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Run export for a test org — verify manifest.json includes `complete` field
- [ ] Verify export ZIP structure unchanged (same file paths)

---

## Phase 2: Cron Job Limiting & Health Score Refactor

### Overview
Fix the `sendExpiryReminders` cron (cross-org unbounded query + sequential sends) and refactor `getHealthScore` to use SQL COUNT queries instead of fetching all rows into memory.

### Implementation:

#### 1. Fix `sendExpiryReminders` with limit and batched sends
**File**: `apps/api/src/modules/approvals/approvals.service.ts` (lines 677-738)
**Changes**: Add `.limit(500)` with a logged warning if limit is hit. Replace sequential notification loop with `Promise.allSettled` batches.

```typescript
@Cron('30 * * * *')
async sendExpiryReminders() {
  const db = getDb();
  const now = new Date();
  const twelveHoursFromNow = new Date(Date.now() + 12 * 60 * 60 * 1000);

  const EXPIRY_BATCH_LIMIT = 500;

  const expiringSoon = await db
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.status, 'pending'),
        gt(approvals.expiresAt, now),
        lt(approvals.expiresAt, twelveHoursFromNow),
      ),
    )
    .orderBy(approvals.expiresAt)
    .limit(EXPIRY_BATCH_LIMIT);

  if (expiringSoon.length === 0) return;

  if (expiringSoon.length === EXPIRY_BATCH_LIMIT) {
    log.warn(
      { limit: EXPIRY_BATCH_LIMIT },
      'Expiry reminders hit batch limit — some approvals may not receive reminders this cycle',
    );
  }

  log.info({ count: expiringSoon.length }, 'Sending expiry reminder notifications');

  const byOrg = new Map<string, typeof expiringSoon>();
  for (const approval of expiringSoon) {
    const list = byOrg.get(approval.orgId) ?? [];
    list.push(approval);
    byOrg.set(approval.orgId, list);
  }

  // Batch sends per org using Promise.allSettled
  const SEND_BATCH_SIZE = 10;

  for (const [orgId, orgApprovals] of byOrg) {
    const recipients = await this.recipientResolver.resolve(orgId, 'approvals');

    for (let i = 0; i < orgApprovals.length; i += SEND_BATCH_SIZE) {
      const batch = orgApprovals.slice(i, i + SEND_BATCH_SIZE);
      await Promise.allSettled(
        batch.map((approval) => {
          const ruleName = approval.ruleSnapshot?.name ?? 'a rule';
          const hoursLeft = Math.max(1, Math.round(
            (new Date(approval.expiresAt).getTime() - Date.now()) / 3_600_000,
          ));

          return this.notificationsService.notify({
            orgId,
            category: 'approvals',
            title: `Expiring soon: ${ruleName}`,
            body: `This approval request expires in ${hoursLeft} hours. Review it before it closes automatically.`,
            actionUrl: `${appConfig.frontendUrl}/approvals`,
            resourceType: 'approval',
            resourceId: approval.id,
            severity: 'warning',
            recipients,
            emailTemplateId: 'approval-reminder',
            emailSubject: `Expiring soon: ${ruleName}`,
            emailData: {
              ruleName,
              requestedAt: new Date(approval.createdAt ?? new Date()).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
              hoursRemaining: hoursLeft,
              approvalId: approval.id,
              appUrl: appConfig.frontendUrl,
            },
            suppressionKey: `expiry-reminder:${approval.id}`,
            suppressionWindowMs: 12 * 60 * 60 * 1000,
          });
        }),
      );
    }
  }
}
```

#### 2. Refactor `getHealthScore` to SQL aggregation
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts` (lines 892-924)
**Changes**: Replace two unbounded row-fetching queries with SQL COUNT/aggregation queries. The health score calculation MUST remain accurate — this is not a pagination change, it's a query optimization.

```typescript
async getHealthScore(orgId: string, repoFullName: string) {
  const db = getDb();

  // Count active findings by rule type using SQL aggregation (not row fetch)
  const breakdownRows = await db
    .select({
      rule: findings.rule,
      count: sql<number>`count(*)::int`,
    })
    .from(findings)
    .where(
      and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repoFullName),
        eq(findings.status, 'active'),
      ),
    )
    .groupBy(findings.rule);

  const breakdown = { stale: 0, oversized: 0, missingTests: 0 };
  let totalIssues = 0;
  for (const row of breakdownRows) {
    if (row.rule === 'stale_pr') breakdown.stale = row.count;
    else if (row.rule === 'oversized_pr') breakdown.oversized = row.count;
    else if (row.rule === 'missing_tests') breakdown.missingTests = row.count;
    totalIssues += row.count;
  }

  // Preserve original weighted scoring formula exactly
  const totalWeight = breakdown.stale * 3 + breakdown.oversized * 2 + breakdown.missingTests * 2;

  // Count distinct PRs using SQL (not row fetch + Set dedup)
  const [{ totalPrs }] = await db
    .select({
      totalPrs: sql<number>`count(DISTINCT ${findings.prNumber})::int`,
    })
    .from(findings)
    .where(
      and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repoFullName),
      ),
    );

  const effectiveTotalPrs = totalPrs || 1;
  const maxWeight = effectiveTotalPrs * 7;
  const score = Math.round(Math.max(0, 100 - (totalWeight / maxWeight) * 100));

  // Get last scan time — MUST filter by status='active' to match original behavior
  const [lastScan] = await db
    .select({ scannedAt: findings.lastSeenAt })
    .from(findings)
    .where(and(eq(findings.orgId, orgId), eq(findings.repo, repoFullName), eq(findings.status, 'active')))
    .orderBy(desc(findings.lastSeenAt))
    .limit(1);

  return {
    score,
    totalPrs: effectiveTotalPrs,
    issues: totalIssues,
    scannedAt: lastScan?.scannedAt?.toISOString() ?? null,
    breakdown,
  };
}
```

#### 3. Add `getDegradedOrgs` limit
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts` (lines 796-811)
**Changes**: Add `.limit(500)` with oldest-first ordering. Called by the recovery cron processor which iterates the array to attempt auto-recovery. The limit of 500 (not 100) ensures reasonable coverage during mass degradation events. The cron runs hourly, so any orgs beyond position 500 get picked up in subsequent cycles as earlier orgs recover.

```typescript
async getDegradedOrgs() {
  const db = getDb();
  return db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      plan: organizations.plan,
      degradedAt: organizations.prHealthDegradedAt,
      degradedReason: organizations.prHealthDegradedReason,
      targetRepo: organizations.prHealthDegradedTargetRepo,
      recoveryAttempts: organizations.prHealthRecoveryAttempts,
    })
    .from(organizations)
    .where(isNotNull(organizations.prHealthDegradedAt))
    .orderBy(organizations.prHealthDegradedAt)
    .limit(500);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `getHealthScore`: Verify returns correct breakdown using SQL aggregation (mock db to return grouped counts). Must use original weighted formula: `totalWeight = stale*3 + oversized*2 + missingTests*2`, `score = round(max(0, 100 - (totalWeight / (totalPrs * 7)) * 100))`
- `getHealthScore`: Verify `totalPrs` uses DISTINCT count, handles 0 case (defaults to 1)
- `getHealthScore`: Verify `lastSeen` query filters by `status = 'active'` (not all findings)
- `sendExpiryReminders`: Verify `.limit(500)` is applied to query
- `sendExpiryReminders`: Verify `Promise.allSettled` batching (10 per batch)
- `sendExpiryReminders`: Verify log.warn emitted when limit is hit
- `getDegradedOrgs`: Verify `.limit(500)` is present with oldest-first ordering

#### Integration Tests:
- Health score endpoint: Verify same score returned before/after refactor (regression test)
- Expiry reminders: Verify cron processes up to 500 approvals without timeout

### Success Criteria:

#### Automated Verification:
- [ ] Health score unit tests pass with SQL aggregation
- [ ] Expiry reminder tests pass with batching
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Health score returns same values as before refactor for test data
- [ ] Expiry reminders still send correctly (check notification logs)

---

## Phase 3: Remaining Service Query Limits

### Overview
Add limits to the remaining unbounded queries: `findByOrgAndRepo` (safety-critical enforcement path), `getActiveFindings`, `getSnoozedFindings`, `findByOrg` (freeze windows), and `getPackRules`.

### Implementation:

#### 1. `findByOrgAndRepo` — high ceiling with logged warning
**File**: `apps/api/src/modules/policies/policies.service.ts` (lines 159-171)
**Changes**: Add `.limit(500)` with a logged warning if hit. This is the enforcement hot path — we use a high ceiling (500) to ensure no policies are silently skipped, while still protecting against pathological cases.

```typescript
async findByOrgAndRepo(orgId: string, repo: string) {
  const db = getDb();
  const POLICY_CEILING = 500;

  const results = await db
    .select()
    .from(policies)
    .where(
      and(
        eq(policies.orgId, orgId),
        eq(policies.isActive, true),
        sql`(${policies.repos} = '[]'::jsonb OR ${policies.repos} @> ${JSON.stringify([repo])}::jsonb)`,
      ),
    )
    .limit(POLICY_CEILING);

  if (results.length === POLICY_CEILING) {
    log.warn(
      { orgId, repo, limit: POLICY_CEILING },
      'Policy query hit ceiling — org may have too many policies for this repo',
    );
  }

  return results;
}
```

#### 2. `getActiveFindings` — limit with total count
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts` (lines 959-966)
**Changes**: Add `.limit(200)` and return total count for UI display. Change return type to include pagination metadata.

```typescript
async getActiveFindings(orgId: string, repo: string, options?: { limit?: number; offset?: number }) {
  const db = getDb();
  const limit = options?.limit ?? 200;
  const offset = options?.offset ?? 0;

  const data = await db
    .select()
    .from(findings)
    .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')))
    .orderBy(findings.lastSeenAt)
    .limit(limit)
    .offset(offset);

  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(findings)
    .where(and(eq(findings.orgId, orgId), eq(findings.repo, repo), eq(findings.status, 'active')));

  return { data, total };
}
```

#### 3. `getSnoozedFindings` — limit with total count
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts` (lines 950-957)
**Changes**: Add `.limit(200)` and return total count. Generous limit since users intentionally snoozed these.

```typescript
async getSnoozedFindings(orgId: string, options?: { limit?: number; offset?: number }) {
  const db = getDb();
  const limit = options?.limit ?? 200;
  const offset = options?.offset ?? 0;

  const data = await db
    .select()
    .from(findings)
    .where(and(eq(findings.orgId, orgId), eq(findings.status, 'snoozed'), gt(findings.snoozedUntil, new Date())))
    .orderBy(findings.snoozedUntil)
    .limit(limit)
    .offset(offset);

  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(findings)
    .where(and(eq(findings.orgId, orgId), eq(findings.status, 'snoozed'), gt(findings.snoozedUntil, new Date())));

  return { data, total };
}
```

#### 4. Update PR Health controller for new return types
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Update endpoints to accept `limit`/`offset` query params and return the new shape `{ data, total }`.

```typescript
@Get('findings')
async getFindings(
  @Query('repo') repo: string,
  @Query('limit') limitParam?: string,
  @Query('offset') offsetParam?: string,
  @Req() req: AuthenticatedRequest,
) {
  const orgId = req.org.id;
  const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 200, 1), 200) : 200;
  const offset = offsetParam ? Math.max(parseInt(offsetParam, 10) || 0, 0) : 0;
  return this.prHealthService.getActiveFindings(orgId, repo, { limit, offset });
}

@Get('findings/snoozed')
async getSnoozedFindings(
  @Query('limit') limitParam?: string,
  @Query('offset') offsetParam?: string,
  @Req() req: AuthenticatedRequest,
) {
  const orgId = req.org.id;
  const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 200, 1), 200) : 200;
  const offset = offsetParam ? Math.max(parseInt(offsetParam, 10) || 0, 0) : 0;
  return this.prHealthService.getSnoozedFindings(orgId, { limit, offset });
}
```

#### 5. `findByOrg` (freeze windows) — enforce existing cap
**File**: `apps/api/src/modules/schedules/freeze-window.service.ts` (lines 55-67)
**Changes**: Add `.limit(MAX_WINDOWS_PER_ORG)` to enforce the existing business logic cap at the query level.

```typescript
async findByOrg(orgId: string) {
  const db = getDb();
  const windows = await db
    .select({
      ...getTableColumns(freezeWindows),
      createdByName: users.name,
      endedEarlyByName: sql<string | null>`(SELECT name FROM users WHERE id = ${freezeWindows.endedEarlyBy})`,
    })
    .from(freezeWindows)
    .leftJoin(users, eq(freezeWindows.createdBy, users.id))
    .where(eq(freezeWindows.orgId, orgId))
    .orderBy(desc(freezeWindows.createdAt))
    .limit(MAX_WINDOWS_PER_ORG);
  return windows.map((w) => this.withComputedStatus(w));
}
```

#### 6. `getPackRules` — add safety limit
**File**: `apps/api/src/modules/packs/packs.service.ts` (lines 113-121)
**Changes**: Add `.limit(100)` for QR-002 compliance. Naturally bounded (<10 per pack) but needs the clause.

```typescript
async getPackRules(orgId: string, packId: string) {
  this.assertPackExists(packId);
  const db = getDb();
  return db
    .select()
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)))
    .orderBy(desc(rules.createdAt))
    .limit(100);
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `findByOrgAndRepo`: Verify `.limit(500)` applied, warning logged when hit
- `getActiveFindings`: Verify returns `{ data, total }` shape with limit/offset
- `getSnoozedFindings`: Verify returns `{ data, total }` shape
- `getDegradedOrgs`: Verify `.limit(500)` applied with oldest-first ordering
- `findByOrg`: Verify `.limit(50)` applied
- `getPackRules`: Verify `.limit(100)` applied
- Controller: Verify limit/offset parsing with bounds clamping

#### Integration Tests:
- PR Health findings endpoint: Verify `{ data: Finding[], total: number }` response shape
- Policy enforcement: Verify all policies returned for test org with <500 policies (no silent skip)

### Success Criteria:

#### Automated Verification:
- [ ] All service unit tests pass
- [ ] Controller tests verify new query param handling
- [ ] TypeScript compiles without errors
- [ ] Linting passes

#### Manual Verification:
- [ ] Policy enforcement still evaluates all policies for test repos
- [ ] PR Health findings API returns correct total alongside data
- [ ] Freeze windows page still shows all windows for test org

---

## Phase 4: Frontend — PR Health "Load More" & Export Truncation Warning

### Overview
Add "Showing X of Y" count and "Load more" button to PR Health findings. Add truncation warning banner to export card when export hits limits.

### Implementation:

#### 1. Update API client for new response shapes
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update `getPrHealthFindings` and `getSnoozedFindings` to accept pagination params and return `{ data, total }`.

```typescript
getPrHealthFindings: (repo: string, options?: { limit?: number; offset?: number }) => {
  const params = new URLSearchParams({ repo });
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.offset) params.set('offset', String(options.offset));
  return get<{ data: Finding[]; total: number }>(`/api/pr-health/findings?${params}`);
},

getSnoozedFindings: (options?: { limit?: number; offset?: number }) => {
  const params = new URLSearchParams();
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.offset) params.set('offset', String(options.offset));
  return get<{ data: Finding[]; total: number }>(`/api/pr-health/findings/snoozed?${params}`);
},
```

#### 2. PR Health page — "Load more" for active findings
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Implement "Load more" pattern (same as audit log). Show "Showing X of Y active alerts" count. Initial load = 25, load more in batches of 25.

```typescript
// State additions:
const [findingsTotal, setFindingsTotal] = useState(0);
const [findingsOffset, setFindingsOffset] = useState(0);
const [loadingMore, setLoadingMore] = useState(false);
const FINDINGS_PAGE_SIZE = 25;

// Initial fetch (in the existing data loading function):
const findingsResult = await apiClient.getPrHealthFindings(status.repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 });
setFindings(findingsResult.data);
setFindingsTotal(findingsResult.total);
setFindingsOffset(findingsResult.data.length);

// Load more handler:
const handleLoadMore = async () => {
  if (!selectedRepo || loadingMore) return;
  setLoadingMore(true);
  try {
    const result = await apiClient.getPrHealthFindings(selectedRepo, {
      limit: FINDINGS_PAGE_SIZE,
      offset: findingsOffset,
    });
    setFindings((prev) => [...prev, ...result.data]);
    setFindingsOffset((prev) => prev + result.data.length);
    setFindingsTotal(result.total);
  } finally {
    setLoadingMore(false);
  }
};

// In the Active Alerts section header — add count:
<span className="text-xs text-secondary tabular-nums">
  {findingsTotal > 0 && `Showing ${findings.length} of ${findingsTotal}`}
</span>

// After the findings list — add Load More button:
{findings.length < findingsTotal && (
  <div className="flex justify-center mt-4">
    <Button
      variant="secondary"
      size="sm"
      onClick={handleLoadMore}
      disabled={loadingMore}
    >
      {loadingMore ? 'Loading…' : `Show more (${findingsTotal - findings.length} remaining)`}
    </Button>
  </div>
)}
```

#### 3. PR Health page — snoozed findings count
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Update snoozed section to show total count from API.

```typescript
// State:
const [snoozedTotal, setSnoozedTotal] = useState(0);

// Fetch:
const snoozedResult = await apiClient.getSnoozedFindings({ limit: 200 });
setSnoozedFindings(snoozedResult.data);
setSnoozedTotal(snoozedResult.total);

// In snoozed header:
<span>{snoozedTotal} snoozed</span>
```

#### 4. Export card — truncation warning banner
**File**: `apps/web/src/components/settings/export-card.tsx`
**Changes**: When export status includes `truncated: true`, show a warning banner in the "ready" state section.

```typescript
// Add to the ExportCardState 'ready' type:
type ExportCardState =
  | // ... existing states ...
  | { status: 'ready'; exportId: string; fileName: string; fileSize: number; expiresAt: string; truncated?: boolean; truncations?: Array<{ section: string; exported: number; total: number }> };

// In the "ready" state render section, after the download button:
{state.truncated && state.truncations && (
  <div className="mt-3 rounded-lg border border-warning/20 bg-warning/5 px-3 py-2">
    <p className="text-xs font-medium text-warning">Partial export</p>
    <p className="text-xs text-secondary mt-1">
      {state.truncations.map((t) => (
        <span key={t.section} className="block">
          {t.section}: {t.exported.toLocaleString()} of {t.total.toLocaleString()} records
        </span>
      ))}
    </p>
    <p className="text-xs text-tertiary mt-1">
      Contact support for a complete data export.
    </p>
  </div>
)}
```

#### 5. Update export status polling to capture truncation data
**File**: `apps/web/src/components/settings/export-card.tsx`
**Changes**: When poll returns completed status, capture truncation info in state.

```typescript
// In the polling callback where status transitions to 'ready':
if (data.status === 'completed') {
  setState({
    status: 'ready',
    exportId,
    fileName: data.fileName,
    fileSize: data.fileSize,
    expiresAt: data.expiresAt,
    truncated: data.truncated ?? false,
    truncations: data.truncations ?? [],
  });
  // ... stop polling
}
```

#### 6. Reset pagination on scan/refresh
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: When a scan completes or user manually refreshes, reset offset to 0 and re-fetch from start.

```typescript
// In the scan completion handler and manual refresh:
setFindingsOffset(0);
const freshResult = await apiClient.getPrHealthFindings(repo, { limit: FINDINGS_PAGE_SIZE, offset: 0 });
setFindings(freshResult.data);
setFindingsTotal(freshResult.total);
setFindingsOffset(freshResult.data.length);
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- API client: Verify pagination params are sent correctly
- Export card: Verify truncation banner renders when `truncated: true`
- Export card: Verify no banner when `truncated: false` or missing

#### Integration Tests:
- PR Health page: Verify "Load more" button appears when total > displayed
- PR Health page: Verify count updates after load more
- PR Health page: Verify pagination resets on scan refresh

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] Linting passes
- [ ] Component tests pass

#### Manual Verification:
- [ ] PR Health page shows "Showing 25 of N" when findings > 25
- [ ] "Show more" button loads additional findings and count updates
- [ ] Scan refresh resets to first page
- [ ] Snoozed section shows correct total count
- [ ] Export card shows truncation warning for truncated exports
- [ ] Export card shows no warning for complete exports

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

## Performance Considerations

- **Health score refactor** (Phase 2): SQL `GROUP BY` + `COUNT(DISTINCT)` replaces two full-table scans. Expect 10-100x improvement for repos with many findings.
- **Export batching** (Phase 1): Memory usage bounded at ~10,000 rows per collector instead of unbounded. Slight increase in query count (1 extra COUNT query when truncation detected).
- **`sendExpiryReminders`** (Phase 2): `Promise.allSettled` batches of 10 replaces sequential sends. Throughput increase proportional to batch size.
- **`findByOrgAndRepo`** (Phase 3): `.limit(500)` adds negligible overhead. The warning log is only hit in pathological cases.
- **Frontend "Load more"** (Phase 4): Initial page load reduced from N findings to 25. Total data transfer unchanged if user loads all, but perceived performance improves (first meaningful paint faster).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | `sendExpiryReminders` refactored from sequential sends to `Promise.allSettled` batches |
| QR-002: All queries must have limits | Yes | **Primary fix** — all 10 identified queries get explicit `.limit()` |
| QR-003: No raw parseInt | Yes | Controller limit/offset parsing uses `parseInt` with fallback defaults and `Math.min`/`Math.max` clamping |
| QR-004: JSONB typed access | No | N/A — no new JSONB access introduced |
| QR-005: Rate limiting fail closed | No | N/A — no rate limiting changes |
| QR-006: Dedup respects TTL | No | N/A — no dedup changes |
| QR-007: Token validation | No | N/A — no token handling |
| QR-008: Public endpoints rate limited | No | N/A — no new public endpoints |
| QR-009: Fire-and-forget logging | Yes | Existing `.catch()` on notification sends retained; `Promise.allSettled` surfaces errors |
| QR-010: Loops must have timeouts | No | N/A — no new loops/waits (batch loops terminate on `length < limit`) |
| QR-011: DB commit before fallible | No | N/A — no transactional changes |
| QR-012: No hardcoded enum strings | No | N/A — using existing status constants |
| QR-013: Centralized config | No | N/A — limits are module constants, not env vars |
| QR-014: No conflated states | No | N/A — no status field changes |
| QR-015: Bulk-load before loop | Yes | `collectApprovals` responses fetched using `inArray` batches (1000 IDs per batch) instead of per-approval query |

## Migration Notes

- No database migrations required (all changes are application-level query modifications)
- **CRITICAL: Phase 3 and Phase 4 MUST deploy together** (same PR/commit). Phase 3 changes `getActiveFindings` and `getSnoozedFindings` from returning `Finding[]` to `{ data: Finding[], total: number }`. The frontend (Phase 4) depends on this new shape. Deploying Phase 3 alone will crash the PR Health page because the frontend does `setFindings(result)` expecting an array, and `.map()` on an object throws.
- **Deployment order**: Phase 1 (export) → Phase 2 (cron + score) → Phase 3 + Phase 4 together (service limits + frontend pagination). Phases 1 and 2 are independently shippable with no API contract changes.

## References

- Original ticket: GitHub issue #336
- Prior art: `docs/projects/unbounded-queries-301/implementation-plan.md`
- Quality rules: `docs/context/quality-rules.md` (QR-002)
- Audit baseline: `docs/context/audit-baseline.md` (#336 tracked)
- Existing batching pattern: `apps/api/src/modules/export/export.processor.ts` (audit logs, executions)
- Existing "Load more" pattern: `apps/web/src/app/(dashboard)/audit-log/page.tsx:223-344`
- Existing pagination component: `apps/web/src/components/ui/pagination.tsx`
