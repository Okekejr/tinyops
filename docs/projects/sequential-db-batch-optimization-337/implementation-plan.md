## AI Context Summary

- **Purpose**: Eliminate sequential DB operations in loops across 5 modules, replacing with batch queries per QR-001/QR-015
- **Use When**: Implementing issue #337 — batch optimization for notifications, billing, rules, resend-webhook, and policies modules
- **Key Components**: enforcement-gap.service.ts, rules.service.ts, billing.service.ts, notifications.service.ts, resend-webhook.service.ts
- **Critical Dependencies**: Drizzle ORM (inArray, SQL helpers), PostgreSQL ON CONFLICT, BullMQ scheduler
- **Common Patterns**: Batch UPDATE with inArray, multi-row INSERT with .values([]), bulk SELECT + in-memory loop, PostgreSQL UPSERT
- **Related Files**: docs/context/quality-rules.md (QR-001, QR-015), docs/context/audit-baseline.md (#337)

# Sequential DB Batch Optimization (Issue #337)

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase to ensure tests follow established standards

## Overview

Multiple service methods violate QR-001 (never loop sequential DB updates) and QR-015 (bulk-load before loop, not load-per-iteration). This plan converts all identified N+1 patterns to batch operations across 5 modules, prioritized by user-visible impact. Each phase is independent and can be shipped as a standalone PR.

## Current State Analysis

### Key Discoveries:

- **enforcement-gap.service.ts:335-429** — `findAffectedPRs` runs a per-PR retro-check query inside a per-window loop. Total: ~2 + (num_windows × 2) + (num_prs × 1) queries per dashboard load. With 5 windows × 4 PRs = 25+ queries just for retro-checks.
- **enforcement-gap.service.ts:222-261** — `computeGapWindows` calls `findGapEnd()` once per window group, issuing 1 query each.
- **rules.service.ts:475-511** — `activatePack` does sequential `db.insert(rules).values({...}).returning()` per rule + optional scheduler registration. With 10 rules = 10 inserts + up to 10 scheduler calls.
- **rules.service.ts:141-144** — `createBatch` calls `this.create()` in a loop, each doing full DB insert + scheduler.
- **billing.service.ts:777-792** — `fixBillingDrift` loops up to 50 items doing sequential UPDATE + INSERT (audit log) = 100 queries.
- **notifications.service.ts:358-360** — `batchDisableNonMandatory` iterates 11 categories calling `updatePreference()` (SELECT + UPDATE/INSERT each) = 22 queries.
- **notifications.service.ts:181,208** — `notifyRecipient` calls `getEffectivePreference()` twice and `getOrCreateUnsubscribeToken()` twice per recipient.
- **resend-webhook.service.ts:113-118** — `handleComplained` loops each preference row doing sequential UPDATE. Also has a correctness bug: users with no explicit preference rows continue receiving email after complaint.

### Existing Batch Patterns in Codebase:

- **billing.service.ts:365-376** — `handleSubscriptionDeleted` groups rules by mode and uses `inArray(rules.id, ids)` for batch updates (proven pattern).
- **billing.service.ts:540-559** — `reEnableDowngradeDisabledRules` groups by previousMode with batch `inArray` updates.
- **Notification preferences schema** — Has unique index on `(userId, orgId, category)` supporting `ON CONFLICT` upsert.

## What We're NOT Doing

- Frontend UI changes (batch progress indicators, performance dashboards — tracked separately)
- Changing scheduler registration to parallel (BullMQ calls remain sequential per design)
- Adding new DB indexes (existing indexes `idx_policy_evals_policy_time` and the notification prefs unique index are sufficient; a composite index on policyEvaluations can be added later if profiling shows need)
- Modifying the notification delivery pipeline beyond fixing the duplicate queries in `notifyRecipient`

---

## Phase 1: Policies — Enforcement Gap Batch Queries

### Overview
Fix the worst N+1 problem: the enforcement gap timeline dashboard that decision-makers load repeatedly. Convert per-window and per-PR queries into batched operations.

### Implementation:

#### 1. Batch `findGapEnd` Queries
**File**: `apps/api/src/modules/policies/enforcement-gap.service.ts`
**Changes**: Replace per-window `findGapEnd()` calls with a single batch query that returns the first success evaluation after each window's `lastFailureAt`.

**Current (lines 222-226):**
```typescript
for (const group of windowGroups) {
  const endedAt = await this.findGapEnd(orgId, group.policyId, group.lastFailureAt);
  // ...
}
```

**New approach:**
```typescript
private async batchFindGapEnds(
  orgId: string,
  windowGroups: WindowGroup[],
): Promise<Map<string, Date | null>> {
  if (windowGroups.length === 0) return new Map();

  const db = getDb();
  const results = new Map<string, Date | null>();

  // Build composite conditions for all windows
  const conditions = windowGroups.map((g) =>
    and(
      eq(policyEvaluations.orgId, orgId),
      eq(policyEvaluations.policyId, g.policyId),
      eq(policyEvaluations.status, 'evaluated'),
      gte(policyEvaluations.evaluatedAt, g.lastFailureAt),
    ),
  );

  // Single query: fetch all candidate "gap end" evaluations
  const policyIds = [...new Set(windowGroups.map((g) => g.policyId))];
  const candidates = await db
    .select({
      policyId: policyEvaluations.policyId,
      evaluatedAt: policyEvaluations.evaluatedAt,
    })
    .from(policyEvaluations)
    .where(
      and(
        eq(policyEvaluations.orgId, orgId),
        eq(policyEvaluations.status, 'evaluated'),
        inArray(policyEvaluations.policyId, policyIds),
        gte(
          policyEvaluations.evaluatedAt,
          new Date(Math.min(...windowGroups.map((g) => g.lastFailureAt.getTime()))),
        ),
      ),
    )
    .orderBy(asc(policyEvaluations.evaluatedAt))
    .limit(1000);

  // In-memory: find the earliest success AFTER each window's lastFailureAt
  // Using .find() on sorted candidates: O(windows × candidates).
  // Acceptable because candidates are bounded by a single org's evaluations in the time range
  // (typically <100 rows). If profiling shows this as hot, convert to binary search.
  for (const group of windowGroups) {
    const key = `${group.policyId}:${group.lastFailureAt.toISOString()}`;
    const match = candidates.find(
      (c) =>
        c.policyId === group.policyId &&
        c.evaluatedAt >= group.lastFailureAt,
    );
    results.set(key, match?.evaluatedAt ?? null);
  }

  return results;
}
```

**Integration:** Replace the loop in `computeGapWindows` (lines 222-261) to call `batchFindGapEnds()` once before the loop, then read from the returned Map inside the loop.

#### 2. Batch `findAffectedPRs` Retro-Check Queries
**File**: `apps/api/src/modules/policies/enforcement-gap.service.ts`
**Changes**: Replace per-PR retro-check query with a bulk fetch of all retro-check evaluations for the entire set of affected PRs.

**Current (lines 388-403):**
```typescript
for (const delivery of deliveries) {
  // Per-PR query
  const [retroCheck] = await db
    .select({ evaluatedAt: policyEvaluations.evaluatedAt })
    .from(policyEvaluations)
    .where(
      and(
        eq(policyEvaluations.orgId, orgId),
        eq(policyEvaluations.policyId, policyId),
        eq(policyEvaluations.repo, delivery.repo),
        eq(policyEvaluations.prNumber, delivery.prNumber),
        eq(policyEvaluations.sha, delivery.sha),
        eq(policyEvaluations.status, 'evaluated'),
        gte(policyEvaluations.evaluatedAt, endedAt),
      ),
    )
    .orderBy(asc(policyEvaluations.evaluatedAt))
    .limit(1);
  // ...
}
```

**New approach:**
```typescript
// Before the per-delivery loop, bulk-fetch all retro-check evaluations
// Use raw SQL with (repo, pr_number, sha) tuples to avoid cross-product false positives

// Enrich deliveries with sha from failuresByPr (policyWebhookDeliveries does NOT have sha column)
// failuresByPr is built from windowFailures (policyEvaluations records) keyed by "repo:prNumber"
const enrichedDeliveries = deliveries.map((d) => {
  const key = `${d.repo}:${d.prNumber}`;
  const relatedEval = failuresByPr.get(key);
  return { repo: d.repo, prNumber: d.prNumber, sha: relatedEval?.sha ?? '' };
});

const deliveryTuples = [...new Map(
  enrichedDeliveries
    .filter((d) => d.sha !== '')
    .map((d) => [`${d.repo}:${d.prNumber}:${d.sha}`, d])
).values()];

if (deliveryTuples.length === 0) return [];

const retroChecks = await db
  .select({
    repo: policyEvaluations.repo,
    prNumber: policyEvaluations.prNumber,
    sha: policyEvaluations.sha,
    evaluatedAt: policyEvaluations.evaluatedAt,
  })
  .from(policyEvaluations)
  .where(
    and(
      eq(policyEvaluations.orgId, orgId),
      eq(policyEvaluations.policyId, policyId),
      eq(policyEvaluations.status, 'evaluated'),
      gte(policyEvaluations.evaluatedAt, endedAt),
      sql`(${policyEvaluations.repo}, ${policyEvaluations.prNumber}, ${policyEvaluations.sha}) IN (${sql.join(
        deliveryTuples.map((d) => sql`(${d.repo}, ${d.prNumber}, ${d.sha})`),
        sql`, `,
      )})`,
    ),
  )
  .orderBy(asc(policyEvaluations.evaluatedAt));

// Build lookup map: "repo:prNumber:sha" → evaluatedAt
const retroMap = new Map<string, Date>();
for (const rc of retroChecks) {
  const key = `${rc.repo}:${rc.prNumber}:${rc.sha}`;
  if (!retroMap.has(key)) {
    retroMap.set(key, rc.evaluatedAt);
  }
}

// In the delivery loop, just look up from map
for (const delivery of uniqueDeliveries) {
  const key = `${delivery.repo}:${delivery.prNumber}:${delivery.sha}`;
  const retroCheckedAt = retroMap.get(key) ?? null;
  // ... build AffectedPR object
}
```

**Why tuple matching instead of separate inArray:** Using `(repo, pr_number, sha) IN (VALUES ...)` prevents cross-product false positives. Separate `inArray` on repo and prNumber independently would match `repoA/PR#2` when only `repoA/PR#1` and `repoB/PR#2` were intended. The tuple approach matches exact combinations only.

**No .limit() needed:** The result set is naturally bounded by the tuple list size (max deliveries per window, typically <50) and the composite WHERE clause (specific orgId + policyId + status + evaluatedAt range). The `idx_policy_evals_policy_time` index on `(policyId, evaluatedAt)` provides efficient access.

**Note on index usage:** The available index is `idx_policy_evals_policy_time` on `(policyId, evaluatedAt)` — not a 4-column composite. This is sufficient because the query filters on a single policyId with an evaluatedAt range, and the tuple IN clause further narrows results in-memory. For orgs with very high evaluation volumes, a composite index on `(orgId, policyId, status, evaluatedAt)` could be added as a future optimization, but is not required for correctness.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `batchFindGapEnds`: verify correct match when multiple windows share a policyId, verify null return when no success exists after lastFailureAt, verify correct behavior with overlapping time ranges
- `findAffectedPRs` (refactored): verify retroMap correctly matches repo:prNumber:sha composites, verify PRs without retro-checks get null, verify deduplication of deliveries still works

#### Integration Tests:
- `computeGapWindows` end-to-end: seed 5 window groups with 4 PRs each, verify response matches expected structure. Verify per-window queries reduced from O(windows × PRs) to O(windows) (1 retro-check batch per window instead of 1 per PR)
- Performance assertion: `computeGapWindows` with 20 windows and 50 PRs completes in <500ms (server-side)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for `batchFindGapEnds` and refactored `findAffectedPRs`
- [ ] Integration test with 20 windows / 50 PRs passes within 500ms
- [ ] TypeScript compilation passes
- [ ] Existing enforcement-gap tests still pass

#### Manual Verification:
- [ ] Enforcement gap timeline loads correctly with real data
- [ ] Gap windows show correct endedAt dates
- [ ] Affected PRs show correct retroCheckedAt status
- [ ] No regressions in policy dashboard
- [ ] Verify any loading skeleton/spinner on the gap timeline still behaves well with sub-500ms loads (no jarring flash)

---

## Phase 2: Rules — Batch Insert for Pack Activation and createBatch

### Overview
Fix the onboarding-critical path: rule pack activation and batch rule creation. Convert sequential INSERT + scheduler registration into bulk INSERT followed by sequential scheduler calls.

### Implementation:

#### 1. Batch `activatePack` DB Inserts
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential `db.insert().values({single}).returning()` per rule with a single multi-row insert, then register schedulers sequentially after.

**Current (lines 475-511):**
```typescript
for (const yaml of rulesYaml) {
  const parsed = this.parser.parseOne(yaml);
  this.validator.validate(parsed, orgPlan);
  const [rule] = await db.insert(rules).values({...}).returning();
  created.push(rule);
  if (parsed.trigger.type !== 'webhook') {
    await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
  }
}
```

**New approach:**
```typescript
// Step 1: Parse and validate all rules upfront
const parsedRules: Array<{ yaml: string; parsed: ParsedRule }> = [];
for (const yaml of rulesYaml) {
  const parsed = this.parser.parseOne(yaml);
  this.validator.validate(parsed, orgPlan);
  parsedRules.push({ yaml, parsed });
}

// Step 2: Bulk insert all rules in one query
const insertValues = parsedRules.map(({ yaml, parsed }) => ({
  orgId,
  name: parsed.name,
  description: parsed.description ?? null,
  yamlSource: yaml,
  parsedRule: parsed,
  triggerType: parsed.trigger.type,
  triggerConfig: parsed.trigger,
  conditionConfig: parsed.condition ?? null,
  actionConfig: parsed.action,
  scheduleGuard: parsed.scheduleGuard ?? null,
  webhookSecret: parsed.trigger.type === 'webhook' ? generateWebhookSecret() : null,
  packId,
  createdBy: null,
}));

const created = await db.insert(rules).values(insertValues).returning();

// Step 3: Register schedulers sequentially (BullMQ is inherently sequential)
for (let i = 0; i < created.length; i++) {
  const rule = created[i];
  const { parsed } = parsedRules[i];
  if (parsed.trigger.type === 'webhook') continue;
  try {
    await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
  } catch (error) {
    logger.error({ err: error, ruleId: rule.id }, 'Scheduler registration failed during pack activation');
    await db
      .update(rules)
      .set({ schedulerStatus: 'registration_failed' })
      .where(eq(rules.id, rule.id));
    await this.scheduleRetryRegistration(rule.id, orgId, parsed.trigger, parsed.name);
  }
}
```

**Atomicity and partial-failure handling:**

The bulk INSERT is atomic — if one rule has a name collision, PostgreSQL rolls back the entire batch. To preserve the user experience of partial success:

1. **Pre-flight validation** before the INSERT: check for name conflicts upfront:
```typescript
const existingNames = await db
  .select({ name: rules.name })
  .from(rules)
  .where(
    and(
      eq(rules.orgId, orgId),
      inArray(rules.name, parsedRules.map((r) => r.parsed.name)),
    ),
  );
if (existingNames.length > 0) {
  throw new AppException({
    code: 'RULE_NAME_CONFLICT',
    message: `Cannot activate pack: rules named ${existingNames.map((r) => `'${r.name}'`).join(', ')} already exist. Remove or rename them first.`,
    status: HttpStatus.CONFLICT,
    recoverable: true,
  });
}
```

2. **Fallback on unexpected DB error**: If the bulk INSERT fails despite pre-flight checks (e.g., race condition where another request creates a conflicting name between check and insert, or transient connection issue), catch and return a specific error:
```typescript
try {
  const created = await db.insert(rules).values(insertValues).returning();
} catch (err) {
  logger.error({ err, orgId, packId }, 'Bulk rule insert failed');
  const isConflict = String(err).includes('unique constraint') || String(err).includes('duplicate key');
  throw new AppException({
    code: isConflict ? 'RULE_NAME_CONFLICT' : 'RULE_CREATION_FAILED',
    message: isConflict
      ? 'A rule name conflict occurred during creation (concurrent modification). No rules were modified. Please retry.'
      : 'Failed to create rules. No rules were modified. Please retry.',
    status: isConflict ? HttpStatus.CONFLICT : HttpStatus.INTERNAL_SERVER_ERROR,
    recoverable: true,
  });
}
```

This preserves a clear user experience: either all rules succeed (happy path), or the user gets an actionable error message identifying the conflict. Scheduler registration failures are handled independently with retry queues (existing pattern preserved).

#### 2. Batch `createBatch` DB Inserts
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential `this.create()` calls with the same bulk-insert pattern.

**Current (lines 141-144):**
```typescript
for (const parsed of parsedRules) {
  const rule = await this.create(orgId, this.serializeRule(parsed), orgPlan);
  created.push(rule);
}
```

**New approach:**
```typescript
// Step 1: Build insert values for all rules
const insertValues = parsedRules.map((parsed) => ({
  orgId,
  name: parsed.name,
  description: parsed.description ?? null,
  yamlSource: this.serializeRule(parsed),
  parsedRule: parsed,
  triggerType: parsed.trigger.type,
  triggerConfig: parsed.trigger,
  conditionConfig: parsed.condition ?? null,
  actionConfig: parsed.action,
  scheduleGuard: parsed.scheduleGuard ?? null,
  webhookSecret: parsed.trigger.type === 'webhook' ? generateWebhookSecret() : null,
  createdBy: null,
}));

// Step 2: Pre-flight name conflict check (same as activatePack)
const existingNames = await db
  .select({ name: rules.name })
  .from(rules)
  .where(
    and(
      eq(rules.orgId, orgId),
      inArray(rules.name, parsedRules.map((r) => r.name)),
    ),
  );
if (existingNames.length > 0) {
  throw new AppException({
    code: 'RULE_NAME_CONFLICT',
    message: `Rules named ${existingNames.map((r) => `'${r.name}'`).join(', ')} already exist.`,
    status: HttpStatus.CONFLICT,
    recoverable: true,
  });
}

// Step 3: Bulk insert
const created = await db.insert(rules).values(insertValues).returning();

// Step 4: Register schedulers + handle failures (same pattern as activatePack)
const results: Array<{ rule: typeof created[0]; warnings?: string[] }> = [];
for (let i = 0; i < created.length; i++) {
  const rule = created[i];
  const parsed = parsedRules[i];
  const warnings: string[] = [];
  if (parsed.trigger.type !== 'webhook') {
    try {
      await this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
    } catch (error) {
      logger.error({ err: error, ruleId: rule.id }, 'Scheduler registration failed');
      await db
        .update(rules)
        .set({ schedulerStatus: 'registration_failed' })
        .where(eq(rules.id, rule.id));
      await this.scheduleRetryRegistration(rule.id, orgId, parsed.trigger, parsed.name);
      warnings.push('Scheduler registration failed — will retry automatically');
    }
  }
  results.push({ rule, warnings: warnings.length > 0 ? warnings : undefined });
}
```

#### 3. Extract Shared Helper
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Extract the "build insert values from parsed rules" logic into a private helper to avoid duplication between `activatePack` and `createBatch`.

```typescript
private buildRuleInsertValues(
  orgId: string,
  parsedRules: Array<{ yaml: string; parsed: ParsedRule }>,
  options?: { packId?: string; createdBy?: string; callerRole?: string },
) {
  return parsedRules.map(({ yaml, parsed }) => ({
    orgId,
    name: parsed.name,
    description: parsed.description ?? null,
    yamlSource: yaml,
    parsedRule: parsed,
    triggerType: parsed.trigger.type,
    triggerConfig: parsed.trigger,
    conditionConfig: parsed.condition ?? null,
    actionConfig: parsed.action,
    scheduleGuard: parsed.schedule_guard ? {
      duringBusinessHours: parsed.schedule_guard.during_business_hours,
      excludeFreezeWindows: parsed.schedule_guard.exclude_freeze_windows,
      daysOfWeek: parsed.schedule_guard.days_of_week,
    } : null,
    webhookSecret: parsed.trigger.type === 'webhook' ? randomBytes(32).toString('hex') : null,
    packId: options?.packId ?? null,
    createdBy: options?.createdBy ?? null,
    // Members auto-shadow: if callerRole is 'member', set mode to shadow
    ...(options?.callerRole === 'member' ? { mode: 'shadow', enabled: true } : {}),
  }));
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `activatePack`: verify single DB insert call for 10 rules (mock db.insert to assert .values() receives array of 10)
- `activatePack`: verify scheduler registration failure for one rule doesn't affect others
- `activatePack`: verify packId is set on all created rules
- `activatePack`: verify pre-flight name conflict check throws RULE_NAME_CONFLICT with conflicting names listed
- `activatePack`: verify `scheduleGuard` snake-to-camel transformation produces correct camelCase object
- `createBatch`: verify bulk insert + sequential scheduler registration pattern
- `createBatch`: verify pre-flight name conflict check before insert
- `buildRuleInsertValues`: verify webhookSecret generated only for webhook triggers
- `buildRuleInsertValues`: verify callerRole='member' produces mode='shadow', enabled=true

#### Integration Tests:
- `activatePack` with 10-rule pack: verify all 10 rules created, correct packId, schedulers registered
- `createBatch` with 5 rules: verify all created, verify parse errors don't block valid rules
- Performance: `activatePack` with 15 rules completes in <500ms server-side

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for refactored `activatePack` and `createBatch`
- [ ] Integration test with 15-rule pack passes within 500ms
- [ ] TypeScript compilation passes
- [ ] Existing rules tests still pass (especially scheduler retry behavior)

#### Manual Verification:
- [ ] Activate a rule pack via UI — all rules appear correctly
- [ ] Each rule's scheduler status is correct (registered or registration_failed with retry queued)
- [ ] Batch YAML upload creates all rules in one operation
- [ ] No duplicate rules created on error/retry
- [ ] Name conflict error is clear and actionable (lists conflicting rule names)
- [ ] Frontend handles the conflict error gracefully (shows message, no partial state)

---

## Phase 3: Billing — Batch fixBillingDrift

### Overview
Convert the admin billing reconciliation from 100 sequential queries (50 items × UPDATE + INSERT) to grouped batch operations with consolidated audit logging.

### Implementation:

#### 1. Group Fixes by Update Shape and Batch
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: Replace per-item sequential UPDATE + logBillingEvent with grouped batch updates and batch audit log inserts.

**Current (lines 777-792):**
```typescript
for (const fix of fixes) {
  const updates: Record<string, unknown> = {};
  if (fix.plan) updates.plan = fix.plan;
  if (fix.paymentStatus) updates.paymentStatus = fix.paymentStatus;
  if (Object.keys(updates).length > 0) {
    updates.updatedAt = new Date();
    await db.update(organizations).set(updates).where(eq(organizations.id, fix.orgId));
    fixed++;
    await this.logBillingEvent(fix.orgId, 'reconciliation.fix', `...`);
  }
}
```

**New approach:**
```typescript
const now = new Date();

// Step 1: Group fixes by their update shape (same plan + paymentStatus combination)
type UpdateShape = { plan?: string; paymentStatus?: string };
const groups = new Map<string, { updates: UpdateShape; orgIds: string[]; descriptions: Map<string, string> }>();

for (const fix of fixes) {
  const updates: UpdateShape = {};
  if (fix.plan) updates.plan = fix.plan;
  if (fix.paymentStatus) updates.paymentStatus = fix.paymentStatus;
  if (Object.keys(updates).length === 0) continue;

  const key = JSON.stringify(updates);
  const group = groups.get(key) ?? { updates, orgIds: [], descriptions: new Map() };
  group.orgIds.push(fix.orgId);
  group.descriptions.set(
    fix.orgId,
    `Billing state reconciled: ${Object.entries(updates).map(([k, v]) => `${k} → ${v}`).join(', ')}`,
  );
  groups.set(key, group);
}

// Step 2: Batch UPDATE per group with per-group error isolation
let fixed = 0;
const failedOrgIds: string[] = [];
for (const [, group] of groups) {
  try {
    await db
      .update(organizations)
      .set({ ...group.updates, updatedAt: now })
      .where(inArray(organizations.id, group.orgIds));
    fixed += group.orgIds.length;
  } catch (err) {
    logger.error({ err: String(err), orgIds: group.orgIds }, 'Batch billing fix failed for group');
    failedOrgIds.push(...group.orgIds);
  }
}

// Step 3: Batch INSERT audit logs (only for successfully-fixed orgs)
const successfulGroups = [...groups.values()].filter(
  (group) => !group.orgIds.some((id) => failedOrgIds.includes(id)),
);
const auditValues = successfulGroups.flatMap((group) =>
  group.orgIds.map((orgId) => ({
    orgId,
    eventType: 'reconciliation.fix',
    description: group.descriptions.get(orgId)!,
  })),
);

if (auditValues.length > 0) {
  try {
    await db.insert(billingEvents).values(auditValues);
  } catch (err) {
    logger.error({ err: String(err), count: auditValues.length }, 'Failed to batch-log billing events');
  }
}

return { fixed, ...(failedOrgIds.length > 0 ? { failedOrgIds } : {}) };
```

**Error isolation:** Each update-shape group is independently wrapped in try/catch. If one group fails (e.g., concurrent modification), other groups still succeed. The response includes `failedOrgIds` when failures occur, giving the admin visibility into what needs retry. Audit logs are only inserted for successfully-fixed orgs (the `auditValues` flatMap filters based on the successful groups).

**Atomicity trade-off:** Within a group, all orgs succeed or fail together. Since all orgs in a group receive the exact same update (same plan + status), a failure would be a DB-level issue (connection timeout), not a per-org data issue. This is acceptable because the admin can retry the failed group.

**Worst case query count:** Instead of 100 queries (50 × 2), this issues at most N_unique_shapes + 1 queries. Typically 2-4 unique shapes means 3-5 total queries.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `fixBillingDrift`: verify grouping logic (2 items with same plan → 1 batch UPDATE)
- `fixBillingDrift`: verify items with different plan+status combinations are grouped separately
- `fixBillingDrift`: verify empty updates (no plan, no paymentStatus) are skipped
- `fixBillingDrift`: verify audit log batch insert contains correct descriptions per org
- `fixBillingDrift`: verify audit log failure doesn't throw (matches existing error-swallowing behavior)
- `fixBillingDrift`: verify per-group error isolation (one group fails → other groups still succeed)
- `fixBillingDrift`: verify response includes `failedOrgIds` when a group fails
- `fixBillingDrift`: verify audit logs only inserted for successfully-fixed orgs

#### Integration Tests:
- Batch fix 50 items with 3 different update shapes: verify all orgs updated correctly
- Verify billing events table has correct per-org descriptions after batch fix
- Performance: 50-item fix completes in <200ms server-side

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for refactored `fixBillingDrift`
- [ ] Integration test with 50 items passes within 200ms
- [ ] TypeScript compilation passes
- [ ] Existing billing tests still pass

#### Manual Verification:
- [ ] Admin billing reconciliation page works correctly
- [ ] Each fixed org shows correct plan/paymentStatus after fix
- [ ] Audit log entries are correct and queryable per-org
- [ ] "Fixed: N" count is accurate

---

## Phase 4: Notifications — Batch Disable and Prefetch Optimization

### Overview
Convert `batchDisableNonMandatory` from 22 sequential queries to a single UPSERT, and eliminate duplicate queries in `notifyRecipient` via prefetching.

### Implementation:

#### 1. Batch `batchDisableNonMandatory` with UPSERT
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Replace per-category `updatePreference()` calls with a single PostgreSQL `ON CONFLICT ... DO UPDATE` operation.

**Current (lines 358-360):**
```typescript
for (const category of categories) {
  await this.updatePreference(userId, orgId, category, { emailEnabled: false }, options);
}
```

**New approach:**
```typescript
async batchDisableNonMandatory(
  userId: string,
  orgId: string,
  options?: { source?: string; actorId?: string },
): Promise<void> {
  const db = getDb();
  const categories = Object.keys(DEFAULT_PREFERENCES).filter(
    (c) => !MANDATORY_CATEGORIES.includes(c),
  );

  const now = new Date();
  const updatedBy = options?.actorId ?? userId;
  const updatedVia = options?.source ?? 'authenticated';

  // Single UPSERT: insert-or-update all 11 categories in one raw SQL query
  // Drizzle's sql template tag automatically parameterizes interpolated values (no injection risk)
  const values = categories.map((category) => ({
    userId,
    orgId,
    category,
    emailEnabled: false,
    emailFrequency: DEFAULT_PREFERENCES[category]?.emailFrequency ?? 'immediate',
    updatedAt: now,
    updatedBy,
    updatedVia,
  }));

  await db.execute(sql`
    INSERT INTO notification_preferences (user_id, org_id, category, email_enabled, email_frequency, updated_at, updated_by, updated_via)
    VALUES ${sql.join(
      values.map(
        (v) => sql`(${v.userId}, ${v.orgId}, ${v.category}, ${v.emailEnabled}, ${v.emailFrequency}, ${v.updatedAt}, ${v.updatedBy}, ${v.updatedVia})`,
      ),
      sql`, `,
    )}
    ON CONFLICT (user_id, org_id, category)
    DO UPDATE SET
      email_enabled = false,
      updated_at = EXCLUDED.updated_at,
      updated_by = EXCLUDED.updated_by,
      updated_via = EXCLUDED.updated_via
  `);
  // MAINTAINABILITY NOTE: This raw SQL must be updated manually if the notification_preferences
  // schema changes (columns added/renamed/removed). The trade-off is accepted because Drizzle
  // does not support multi-row ON CONFLICT DO UPDATE natively. If Drizzle adds this capability
  // in a future version, migrate to the type-safe API.

  void this.auditWriter.write({
    orgId,
    actorId: updatedBy,
    action: 'notification.bulk_unsubscribed',
    resourceType: 'notification_preference',
    resourceId: null,
    resourceName: null,
    metadata: { categories, source: updatedVia },
  }).catch((err) => logger.error({ err, userId }, 'Failed to write bulk unsubscribe audit event'));
}
```

#### 2. Eliminate Duplicate Queries in `notifyRecipient`
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Remove duplicate calls to `getEffectivePreference()` and `getOrCreateUnsubscribeToken()` within a single `notifyRecipient` invocation.

**Current (line 181 and line 208):**
```typescript
// Line 181: First call
const prefs = await this.getEffectivePreference(userId, orgId, category);
if (!prefs.emailEnabled) return;
if (prefs.emailFrequency === 'daily_digest') return;

// ... (27 lines later)

// Line 208: DUPLICATE - same data fetched again
const prefs = await this.getEffectivePreference(recipient.userId, orgId, category);
```

**New approach:** Cache the first call and reuse:
```typescript
// Fetch once at line 181
const prefs = await this.getEffectivePreference(userId, orgId, category);
if (!prefs.emailEnabled) return;
if (prefs.emailFrequency === 'daily_digest') return;

// ... later, reuse `prefs` instead of querying again
frequencyOptions = {
  current: prefs.emailFrequency as 'immediate' | 'daily_digest',
  // ...
};
```

Same for `getOrCreateUnsubscribeToken` — called at line 190 and again at line 206. Store the result:
```typescript
// Fetch once
const unsubToken = await this.getOrCreateUnsubscribeToken(recipient.userId, orgId);
const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubToken}`;

// Reuse unsubToken later instead of calling getOrCreateUnsubscribeToken again
const freqToken = unsubToken; // Same token, no second query needed
```

#### 3. Bulk Prefetch for Multi-Recipient Notifications
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: In the `notify()` method (which calls `notifyRecipient` per recipient), prefetch all user records and preferences before the loop.

**Current pattern (in `notify` method):**
```typescript
for (const recipient of recipients) {
  await this.notifyRecipient(recipient, params);
  // Each call independently queries user, preferences, token
}
```

**New approach:** Add a prefetch step before the loop with graceful degradation:
```typescript
// Prefetch all user data for recipients with userId
// On prefetch failure, fall back to per-recipient queries (existing behavior)
const userIds = recipients
  .filter((r) => r.userId)
  .map((r) => r.userId!);

let prefetchedData: { userMap: Map<string, any>; prefMap: Map<string, any>; tokenMap: Map<string, string> } | null = null;

if (userIds.length > 1) {
  try {
    const [userRecords, prefRecords, tokenRecords] = await Promise.all([
      db.select({ id: users.id, email: users.email, emailBouncedAt: users.emailBouncedAt })
          .from(users)
          .where(inArray(users.id, userIds)),
      db.select()
          .from(notificationPreferences)
          .where(
            and(
              inArray(notificationPreferences.userId, userIds),
              eq(notificationPreferences.orgId, orgId),
              eq(notificationPreferences.category, category),
            ),
          ),
      db.select()
          .from(unsubscribeTokens)
          .where(
            and(
              inArray(unsubscribeTokens.userId, userIds),
              eq(unsubscribeTokens.orgId, orgId),
            ),
          ),
    ]);

    prefetchedData = {
      userMap: new Map(userRecords.map((u) => [u.id, u])),
      prefMap: new Map(prefRecords.map((p) => [p.userId, p])),
      tokenMap: new Map(tokenRecords.map((t) => [t.userId, t.token])),
    };
  } catch (err) {
    logger.error({ err, recipientCount: userIds.length }, 'Prefetch failed, falling back to per-recipient queries');
    // prefetchedData stays null — notifyRecipient will query individually
  }
}

// Pass prefetched data (or null for graceful degradation)
for (const recipient of recipients) {
  await this.notifyRecipient(recipient, params, prefetchedData);
}
```

**Graceful degradation:** If the prefetch `Promise.all` fails (DB timeout, connection issue), the system falls back to per-recipient queries (existing behavior). No recipients are lost due to a prefetch failure. The `notifyRecipient` method checks if prefetched data is available and uses it; otherwise queries individually.

**When prefetch activates:** Only when `userIds.length > 1`. Single-recipient notifications (the common case for most alerts) skip the prefetch entirely — no added complexity or latency for the happy path.

**Snapshot semantics note:** The prefetch model snapshots all preferences at the start of the batch. A user who updates their preferences between the prefetch and their notification being sent will not see the change respected for that batch. This window is milliseconds (not seconds), and is acceptable for the stated batch sizes (typically 2-5 recipients). Add a code comment noting this design choice so future engineers do not assume real-time preference checking during batch sends.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `batchDisableNonMandatory`: verify single SQL UPSERT query issued (not 22 individual queries)
- `batchDisableNonMandatory`: verify all 11 non-mandatory categories are disabled
- `batchDisableNonMandatory`: verify mandatory categories are NOT affected
- `batchDisableNonMandatory`: verify audit event includes all categories
- `notifyRecipient`: verify `getEffectivePreference` called exactly once (not twice)
- `notifyRecipient`: verify `getOrCreateUnsubscribeToken` called exactly once (not twice)

#### Integration Tests:
- Bulk unsubscribe for user with existing preferences: verify all set to emailEnabled=false
- Bulk unsubscribe for user with NO existing preferences: verify rows created with emailEnabled=false
- Multi-recipient notification: verify only 3 prefetch queries issued regardless of recipient count
- Multi-recipient notification with prefetch failure: verify graceful fallback to per-recipient queries (all recipients still notified)
- Single-recipient notification: verify prefetch is skipped entirely (no overhead)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for refactored `batchDisableNonMandatory` and `notifyRecipient`
- [ ] Integration test verifies single-query UPSERT
- [ ] TypeScript compilation passes
- [ ] Existing notification tests still pass

#### Manual Verification:
- [ ] "Unsubscribe from all" link in email works correctly
- [ ] User preferences page shows all non-mandatory as disabled after bulk unsubscribe
- [ ] Email delivery still respects preferences (no duplicate sends)
- [ ] Audit trail shows correct bulk unsubscribe event

---

## Phase 5: Resend Webhook — Batch Update + Correctness Bug Fix

### Overview
Convert `handleComplained` from sequential per-preference UPDATEs to a single batch UPDATE, and fix the critical correctness bug where users on defaults (no explicit preference rows) continue receiving email after filing a spam complaint.

### Implementation:

#### 1. Batch UPDATE for Existing Preferences
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
**Changes**: Replace per-preference loop with single UPDATE using WHERE clause. Use `not(inArray(...))` pattern from `drizzle-orm` (matching existing codebase convention — see rules.service.ts:664).

**Current (lines 113-118):**
```typescript
const prefs = await db
  .select()
  .from(notificationPreferences)
  .where(eq(notificationPreferences.userId, user.id));

for (const pref of prefs) {
  if (MANDATORY_CATEGORIES.includes(pref.category)) continue;
  await db
    .update(notificationPreferences)
    .set({ emailEnabled: false, updatedAt: new Date() })
    .where(eq(notificationPreferences.id, pref.id));
}
```

**New approach:**
```typescript
const now = new Date();

// Step 1: Mark user as suppressed (existing line 100-106 stays the same)
await db
  .update(users)
  .set({ emailBouncedAt: now, emailSuppressionReason: 'complained' })
  .where(eq(users.id, user.id));

// Step 2: Batch disable ALL existing non-mandatory preferences in one query
// Intentionally cross-org: spam complaint suppresses email across ALL orgs for this user.
// This is correct because the complaint is against the user's email address, not org-specific.
await db
  .update(notificationPreferences)
  .set({ emailEnabled: false, updatedAt: now, updatedVia: 'spam_complaint' })
  .where(
    and(
      eq(notificationPreferences.userId, user.id),
      not(inArray(notificationPreferences.category, MANDATORY_CATEGORIES)),
    ),
  );

// Step 3: FIX CORRECTNESS BUG — Insert disabled rows for categories with no existing preference
// This ensures getEffectivePreference() returns emailEnabled=false instead of falling back to defaults
const NON_MANDATORY = Object.keys(DEFAULT_PREFERENCES).filter(
  (c) => !MANDATORY_CATEGORIES.includes(c),
);

// Get all orgIds for this user
const userOrgs = await db
  .select({ orgId: orgMembers.orgId })
  .from(orgMembers)
  .where(eq(orgMembers.userId, user.id));

if (userOrgs.length > 0) {
  // Query existing preferences per-org to correctly identify missing categories per org
  const existingPrefs = await db
    .select({
      orgId: notificationPreferences.orgId,
      category: notificationPreferences.category,
    })
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, user.id),
        inArray(notificationPreferences.orgId, userOrgs.map((o) => o.orgId)),
      ),
    );

  // Build per-org set of existing categories
  const existingByOrg = new Map<string, Set<string>>();
  for (const pref of existingPrefs) {
    const set = existingByOrg.get(pref.orgId) ?? new Set();
    set.add(pref.category);
    existingByOrg.set(pref.orgId, set);
  }

  // Build insert values for missing categories per org
  const insertValues = userOrgs.flatMap((org) => {
    const existingSet = existingByOrg.get(org.orgId) ?? new Set();
    return NON_MANDATORY
      .filter((c) => !existingSet.has(c))
      .map((category) => ({
        userId: user.id,
        orgId: org.orgId,
        category,
        emailEnabled: false,
        emailFrequency: DEFAULT_PREFERENCES[category]?.emailFrequency ?? 'immediate',
        updatedAt: now,
        updatedVia: 'spam_complaint' as const,
      }));
  });

  if (insertValues.length > 0) {
    await db
      .insert(notificationPreferences)
      .values(insertValues)
      .onConflictDoNothing();
  }
}
```

**Why `onConflictDoNothing`:** The unique index `(userId, orgId, category)` prevents duplicates. If a preference row already exists (was updated in Step 2), the insert is silently skipped. This handles race conditions where preferences are created between Step 2 and Step 3.

**Defense-in-depth:** The `emailBouncedAt` flag on the user record (Step 1) already blocks all email delivery in `notifyRecipient` (line ~175: `if (user?.emailBouncedAt) return;`). The preference updates in Steps 2-3 provide defense-in-depth AND correct the data state for the preferences UI — so if the user visits their notification settings, they see accurate "disabled" states rather than misleading "enabled" defaults.

**UI communication of suppression:** The `updatedVia: 'spam_complaint'` source marker is persisted on all created/updated preference rows. The existing preferences API endpoint should surface this to the frontend so the UI can display a contextual banner: "Your email preferences were updated after a delivery issue. You can re-enable categories below." This requires a minor frontend change: check if any preferences have `updatedVia === 'spam_complaint'` and show the banner. The re-enable flow works correctly because updating a preference with `emailEnabled: true` via the normal `updatePreference` method will overwrite the disabled state.

**Re-subscribe verification:** When a user re-enables a category after complaint suppression, the `emailBouncedAt` flag on the user record must also be cleared — but ONLY for complaint-suppressed users. Add logic to the existing `updatePreference` method:
```typescript
if (updates.emailEnabled === true && recipient.userId) {
  const [user] = await db
    .select({ emailBouncedAt: users.emailBouncedAt, emailSuppressionReason: users.emailSuppressionReason })
    .from(users)
    .where(eq(users.id, recipient.userId))
    .limit(1);
  // Only clear for complaint suppressions — NOT for hard bounces (email may still be invalid)
  if (user?.emailBouncedAt && user.emailSuppressionReason === 'complained') {
    await db.update(users).set({ emailBouncedAt: null, emailSuppressionReason: null }).where(eq(users.id, recipient.userId));
  }
}
```
This ensures users who complained and then re-subscribe get delivery restored, while users with genuinely invalid email addresses (hard bounces) remain suppressed until the address is verified.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `handleComplained`: verify single batch UPDATE issued (not per-preference loop)
- `handleComplained`: verify mandatory categories NOT disabled (billing, ownership_transfer)
- `handleComplained`: verify missing preference rows are created with emailEnabled=false (correctness bug fix)
- `handleComplained`: verify user's emailBouncedAt is set
- `handleComplained`: verify user with zero existing preferences gets all 11 non-mandatory rows created as disabled
- `handleComplained`: verify multi-org user gets disabled rows per org (not just one org)
- `handleComplained`: verify `updatedVia` is set to 'spam_complaint' on all created/updated rows
- `updatePreference` (re-subscribe): verify setting emailEnabled=true clears emailBouncedAt ONLY when emailSuppressionReason='complained'
- `updatePreference` (re-subscribe): verify setting emailEnabled=true does NOT clear emailBouncedAt when emailSuppressionReason='bounced'

#### Integration Tests:
- User with 5 existing preferences + 6 missing: verify all 11 non-mandatory disabled after complaint
- User with all 13 preferences existing: verify only non-mandatory disabled, mandatory untouched
- Multi-org user (member of 3 orgs): verify disabled rows created correctly per org (unique index respected)
- Verify `getEffectivePreference()` returns emailEnabled=false for ALL categories after complaint (including previously-default ones)
- Verify preferences API returns `updatedVia: 'spam_complaint'` for affected rows (supports frontend banner)

### Success Criteria:

#### Automated Verification:
- [ ] Unit tests pass for refactored `handleComplained`
- [ ] Integration test verifies correctness bug is fixed
- [ ] TypeScript compilation passes
- [ ] Existing resend-webhook tests still pass

#### Manual Verification:
- [ ] Simulate spam complaint webhook → verify user stops receiving all non-mandatory emails
- [ ] Verify user with no explicit preferences also stops receiving emails (bug fix confirmed)
- [ ] Verify mandatory emails (billing, ownership_transfer) still delivered
- [ ] Verify user's preference page shows all non-mandatory as disabled

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests | Performance Assertions |
|-------|-----------|------------------|----------------------|
| 1: Policies | batchFindGapEnds, retroMap lookup | 20 windows / 50 PRs end-to-end | <500ms for full timeline |
| 2: Rules | bulk insert verification, scheduler failure isolation | 15-rule pack activation | <500ms for 15 rules |
| 3: Billing | grouping logic, audit log batching | 50-item batch fix | <200ms for 50 items |
| 4: Notifications | single UPSERT, no duplicate queries | bulk unsubscribe + multi-recipient | <50ms for unsubscribe |
| 5: Resend Webhook | batch update, correctness bug | default-only user suppression | <100ms for complaint |

## Performance Considerations

| Module | Before (queries) | After (queries) | Latency Reduction |
|--------|-----------------|-----------------|-------------------|
| Enforcement Gap (20 windows, 50 PRs) | ~72 | ~23 (1 failures + 1 policies + 1 batchGapEnds + 20 deliveries-per-window + 20 retro-checks-per-window) | ~68% reduction, target <500ms |
| Rule Pack Activation (15 rules) | ~30 | ~2 + N scheduler | ~80% (1-2s → <500ms) |
| Billing Fix Drift (50 items) | ~100 | ~4-5 | ~95% (500ms → <50ms) |
| Notifications Batch Disable | ~22 | ~1 | ~95% (44-110ms → <10ms) |
| Resend Webhook Complaint | ~14 | ~4 | ~70% (28-70ms → <20ms) |

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | **Yes** | This is the primary fix — all loops converted to batch operations |
| QR-002: All queries must have limits | Yes | Phase 1 gap-ends query has `.limit(1000)` safety cap + natural bounds from orgId/policyId/evaluatedAt range. Phase 1 retro-check query is bounded by the tuple IN clause (max deliveries per window). The `computeGapWindows` caller already limits failures to 200 (line 194). Phase 3 bounded by Zod `.max(50)`. No unbounded queries introduced. |
| QR-003: No raw parseInt | No | No parseInt usage in changes |
| QR-004: JSONB typed access | No | No JSONB access changes |
| QR-005: Rate limiting fail-closed | No | No rate limiting changes |
| QR-006: Dedup respects TTL | No | No dedup changes |
| QR-007: Token validation format | No | No token validation changes |
| QR-008: Public endpoints rate limited | No | No new public endpoints |
| QR-009: Fire-and-forget error logging | Yes | Existing audit `.catch()` patterns preserved in Phases 3-5 |
| QR-010: Loops have timeouts | No | No polling loops introduced |
| QR-011: DB commit before fallible side-effects | Yes | Phase 2 addresses this: bulk INSERT first, then scheduler registration. Scheduler failures update status + queue retry (existing pattern preserved) |
| QR-012: No hardcoded string literals | Yes | Using existing constants (MANDATORY_CATEGORIES, DEFAULT_PREFERENCES, RULE_MODES) |
| QR-013: Centralized config | No | No env var access changes |
| QR-014: Distinct states not conflated | No | No status field changes |
| QR-015: Bulk-load before loop | **Yes** | This is the secondary fix — Phase 1 prefetches retro-checks, Phase 4 prefetches user data |

## Migration Notes

- No database schema migrations required — all changes use existing tables and columns
- The unique index `idx_notification_prefs_user_org_cat` on `(userId, orgId, category)` supports the ON CONFLICT upsert in Phases 4-5
- The index `idx_policy_evals_policy_time` on `(policyId, evaluatedAt)` supports Phase 1 batch queries. No 4-column composite index exists; the tuple-based WHERE clause and bounded data sets make it unnecessary at current scale
- API response contract change in Phase 3: `fixBillingDrift` returns `{ fixed, failedOrgIds? }` (additive, non-breaking — `failedOrgIds` only present on partial failure)
- API behavior change in Phase 2: `activatePack` now returns a clear conflict error if rule names collide (previously would partially succeed then fail mid-loop)

## References

- Original ticket: GitHub Issue #337
- Quality rules: `docs/context/quality-rules.md` (QR-001, QR-015)
- Audit baseline: `docs/context/audit-baseline.md` (#337 tracked)
- Existing batch pattern: `apps/api/src/modules/billing/billing.service.ts:365-376` (inArray grouping)
- Notification preferences schema: `packages/db/src/schema/notification-preferences.ts`
- Enforcement gap service: `apps/api/src/modules/policies/enforcement-gap.service.ts`
- Rules service: `apps/api/src/modules/rules/rules.service.ts`
- Billing service: `apps/api/src/modules/billing/billing.service.ts`
- Resend webhook service: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
