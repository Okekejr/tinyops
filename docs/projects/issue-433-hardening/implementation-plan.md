## AI Context Summary

- **Purpose**: Fix JSONB access without validation, fire-and-forget at wrong log level, and information disclosure across 8 backend files + 4 frontend surfaces
- **Use When**: Implementing issue #433 — backend hardening with consumer-facing UX improvements
- **Key Components**: BillingService, DeploySafetyService, ExportProcessor, PolicyWebhookService, PrHealthService, ActionService, UnsubscribeController, NotificationsService, SafeToDeployBanner, UnsubscribePage, InlineStatusBanner, TemplateEditor
- **Critical Dependencies**: NotificationsService (admin alerts), AuditWriterService, Redis, BullMQ health queue, Lucide icons, Framer Motion
- **Common Patterns**: rootLogger.child() structured logging, NotificationsService.notify(), Tailwind semantic tokens (danger/warning/success), WidgetErrorBoundary
- **Related Files**: docs/context/quality-rules.md, docs/context/audit-baseline.md

# Issue #433: JSONB Hardening, Log Level Fixes, Info Disclosure — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for Phases 1-5

## Overview

This plan addresses three categories of quality violations found during the 2026-05-12 deep backend audit:

1. **JSONB access without runtime validation** (QR-004) — 4 locations where raw casts bypass validation
2. **Fire-and-forget at wrong log level** (QR-009) — 3 locations where infrastructure failures are invisible
3. **Information disclosure** — template path traversal + unsubscribe token over-exposure

The plan incorporates findings from Business, UX, and Consumer reviews — every item ships. Backend fixes are paired with user-facing signals so users understand when configs are auto-repaired, health checks are skipped, or tokens expire.

## Current State Analysis

### Key Discoveries:
- `billing.service.ts:245` — `JSON.parse(cached)` with no try/catch. Redis `.catch(() => null)` only handles connection errors, not malformed JSON. Crash-level severity.
- `deploy-safety.service.ts:162-170` — `await this.auditWriter.write(...)` blocks the response. If audit DB write fails, user sees 500 even though Vercel rollback succeeded.
- `deploy-safety.service.ts:92` — Health-check enqueue failure logged at `warn`. Deploy Safety's headline promise (post-deploy verification) silently breaks.
- `export.processor.ts:86-87` — R2 upload stream error at `debug` level. Comment says "expected during cancellation" but also fires for real R2 outages.
- `policy-webhook.service.ts:502` — `row?.config ?? defaults` passes through partial objects with wrong types (e.g., `failureThreshold: "banana"`)
- `pr-health.service.ts:1184` — `conditionConfig as Record<string, unknown>` raw cast. Degrades via `?.` but no explicit validation or warning.
- `team.service.ts:975` — `approvalSettings` cast to `Record<string, unknown> ?? null`. Corrupt data = **silently disabled approvals** (safety-critical).
- `action.service.ts:41-48` — `getContextValue()` traverses prototype chain with no blocklist. User-controlled template paths.
- `notifications.service.ts:1218` — Token TTL is `365 * 24 * 60 * 60 * 1000` (1 year). GET endpoint returns all 14 preference categories.
- `unsubscribe.controller.ts:38-44` — Returns full `preferences` array + `expiresAt` for any valid token.

### Frontend State:
- Unsubscribe page renders all 14 categories as toggles with no indication of which triggered the visit
- SafeToDeployBanner has `safe`/`caution`/`warning` states but no health-check-specific indicator
- No shared inline status/warning banner component exists (each page builds its own)
- Rule builder action-picker has template variable insertion but no path validation
- Design tokens: `bg-{danger,warning,success}/[opacity]`, `text-content-{primary,secondary,tertiary}`, `border-edge`
- Icons: Lucide React exclusively
- Animations: Framer Motion + Tailwind CSS `animate-in`

## What We're NOT Doing

- Full Zod schema refactoring of all JSONB columns (surgical type guards only)
- Migrating existing unsubscribe tokens (grandfather them; new TTL for new tokens only)
- Adding new database tables or columns (using existing structures)
- Changing the unsubscribe controller route structure (same endpoints, scoped responses)
- Refactoring the template engine architecture (blocklist addition only)
- Adding new BullMQ queues (using existing notification paths)

## Implementation Approach

**Strategy**: Fix backend issues first (Phases 1-2), then add user-facing signals (Phase 3), then frontend surfaces (Phases 4-5). Each phase is independently shippable but all ship together.

**Key architectural decisions**:
- Approval settings fallback is RESTRICTIVE (`requireApproval: true, minApprovers: 1`), not permissive
- Admin notifications use `this.notificationsService.notify()` directly (NOT event emitter — no `notification.send` listener exists in this codebase)
- Health check status returned via a new `deploySafetyService.getHealthCheckStatus(orgId)` method, called from the deploy-safety controller alongside the existing Vercel data
- Template blocklist returns `undefined` (same as "variable not found") — no special error thrown. Backend check is case-insensitive (`key.toLowerCase()`)
- Unsubscribe page scoping via query param `?c=category` — no route change needed
- Legacy unsubscribe links (no `?c=` param) retain "Unsubscribe from all" one-click button for CAN-SPAM/GDPR compliance, but hide granular 14-category list
- Extend existing `InlineError` component with severity variants rather than creating a parallel component
- Token TTL stored in `appConfig.unsubscribeTokenTtlMs` for single source of truth
- Resend endpoint always returns `{ sent: true }` regardless of token validity (prevents enumeration)
- Template validation debounced at 500ms on blur, not on every keystroke

---

## Phase 1: Critical Backend Fixes (P0)

### Overview
Fix the two crash-level bugs: billing JSON.parse crash and rollback-audit-500.

### Implementation:

#### 1. Billing Service — Try/Catch JSON.parse
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Lines**: 243-247

**Current code:**
```typescript
const cached = await this.redis.get(`rules-restored:${orgId}`).catch(() => null);
if (cached) {
  rulesRestored = JSON.parse(cached);
}
```

**Change to:**
```typescript
const cached = await this.redis.get(`rules-restored:${orgId}`).catch(() => null);
if (cached) {
  try {
    rulesRestored = JSON.parse(cached);
  } catch (err) {
    log.error({ err, orgId, key: `rules-restored:${orgId}` }, 'Corrupted JSON in Redis cache — deleting key');
    await this.redis.del(`rules-restored:${orgId}`).catch(() => void 0);
  }
}
```

Also fix the second `JSON.parse` at line 256:
```typescript
const cachedExec = await this.redis.get(`restore-first-exec:${orgId}`).catch(() => null);
if (cachedExec) {
  try {
    firstExecutionSinceRestore = JSON.parse(cachedExec);
  } catch (err) {
    log.error({ err, orgId, key: `restore-first-exec:${orgId}` }, 'Corrupted JSON in Redis cache — deleting key');
    await this.redis.del(`restore-first-exec:${orgId}`).catch(() => void 0);
  }
}
```

#### 2. Deploy Safety — Non-Blocking Audit Write
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Lines**: 160-170

**Current code:**
```typescript
const result = await this.integrationsService.executeAction(orgId, 'vercel', 'rollback', { project });

await this.auditWriter.write({
  orgId,
  actorId: userId,
  action: 'rollback',
  resourceType: 'deploy-safety',
  resourceId: project,
  resourceName: project,
  metadata: { result, rateLimitMode: rateLimitResult.mode },
});
```

**Change to:**
```typescript
const result = await this.integrationsService.executeAction(orgId, 'vercel', 'rollback', { project });

this.auditWriter.write({
  orgId,
  actorId: userId,
  action: 'rollback',
  resourceType: 'deploy-safety',
  resourceId: project,
  resourceName: project,
  metadata: { result, rateLimitMode: rateLimitResult.mode },
}).catch((err) => {
  log.error({ err, orgId, project }, 'Failed to write audit for rollback — rollback itself succeeded');
});
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `billing.service.spec.ts`: Verify that corrupted Redis JSON doesn't crash `getBillingStatus()` — returns `rulesRestored: null`
- `billing.service.spec.ts`: Verify Redis key is deleted on parse failure
- `deploy-safety.service.spec.ts`: Verify `triggerRollback()` returns success even when audit write throws

#### Integration Tests:
- `billing.service.spec.ts`: End-to-end with Redis mock returning invalid JSON — endpoint returns 200 with null billing restoration data
- `deploy-safety.service.spec.ts`: Rollback with failing audit writer — response is still `{ success: true }`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=billing.service` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=deploy-safety.service` passes
- [ ] `pnpm --filter @tinyops/api lint` passes (no empty catch violations)

#### Manual Verification:
- [ ] Set invalid JSON in Redis key `rules-restored:{orgId}` — billing status endpoint returns 200
- [ ] Simulate audit writer failure during rollback — user sees success response

---

## Phase 2: Logging Promotions + Health Check Notification (P1)

### Overview
Promote fire-and-forget log levels and add user-facing notification when health check enqueue fails.

### Implementation:

#### 1. Deploy Safety — Health Check Enqueue Error + Notification
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Lines**: 91-93

**Current code:**
```typescript
} catch (err) {
  log.warn({ err, orgId: payload.orgId }, 'Failed to enqueue health check');
}
```

**Change to:**
```typescript
} catch (err) {
  log.error({ err, orgId: payload.orgId, repo: (repo?.full_name as string) ?? 'unknown' }, 'Failed to enqueue health check — deploy will not be verified');

  await this.redis?.set(`health-check-skipped:${payload.orgId}`, '1', 'EX', 3600).catch(() => void 0); // QR-009: intentional — Redis flag is best-effort

  this.notifyHealthCheckSkipped(payload.orgId, (repo?.full_name as string) ?? 'unknown', (headCommit?.id as string)?.slice(0, 7) ?? 'unknown');
}
```

**Add new private method:**
```typescript
private notifyHealthCheckSkipped(orgId: string, repo: string, commit: string): void {
  this.notificationsService.notify({
    orgId,
    category: 'deploy_safety',
    title: 'Deploy verification was skipped',
    body: `Your latest deployment to ${repo} (${commit}) went live, but we could not verify it is working correctly. The automatic health check was skipped. Your app may be fine — check your site manually to confirm.`,
    actionUrl: '/deploy-safety',
    suppressionKey: `health-skip:${orgId}:${commit}`,
    suppressionWindowMs: 30 * 60 * 1000,
  }).catch((err) => {
    log.error({ err, orgId }, 'Failed to send health-check-skipped notification');
  });
}
```

**Dependency change:** Inject `NotificationsService` into `DeploySafetyService` constructor. Add to module providers/imports as needed. The service already injects `integrationsService`, `auditWriter`, and `redis` — adding `notificationsService` follows the same pattern.

#### 2. Export Processor — R2 Upload Error Promotion
**File**: `apps/api/src/modules/export/export.processor.ts`
**Lines**: 86-87

**Current code:**
```typescript
const uploadPromise = this.storage.uploadStream(fileKey, passThrough, 'application/zip')
  .catch((err) => { log.debug({ err, exportId }, 'Upload stream rejected (expected during cancellation)'); });
```

**Change to:**
```typescript
const uploadPromise = this.storage.uploadStream(fileKey, passThrough, 'application/zip')
  .catch(async (err) => {
    const cancelled = await this.isCancelled(exportId).catch(() => false);
    if (cancelled) {
      log.debug({ err, exportId }, 'Upload stream rejected during cancellation');
    } else {
      log.error({ err, exportId, fileKey }, 'R2 upload stream failed — export will not be downloadable');
    }
  });
```

Note: The export processor uses `this.isCancelled(exportId)` which queries the DB for export status (no in-memory Set exists). The async DB check inside `.catch()` is acceptable because this is a fire-and-forget handler — the promise result is not awaited until later when `getObjectSize` runs.

#### 3. Deploy Safety — Slack Notification After Rollback (silent catch promotion)
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts`
**Lines**: 176-183

The existing Slack notification after rollback logs at `warn` without the error object. Promote to `error` with full context:

**Current:**
```typescript
try {
  await this.integrationsService.executeAction(orgId, 'slack', 'send_message', { ... });
} catch {
  log.warn({ orgId }, 'Failed to send rollback Slack notification');
}
```

**Change to:**
```typescript
try {
  await this.integrationsService.executeAction(orgId, 'slack', 'send_message', { ... });
} catch (err) {
  log.error({ err, orgId, project }, 'Failed to send Slack notification for rollback');
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `deploy-safety.service.spec.ts`: Health check enqueue failure calls `notificationsService.notify()` with `deploy_safety` category and user-friendly body
- `deploy-safety.service.spec.ts`: Health check enqueue failure sets Redis `health-check-skipped:{orgId}` flag with 1h TTL
- `deploy-safety.service.spec.ts`: Slack notification failure logs at error level with error object and project name
- `export.processor.spec.ts`: Non-cancellation R2 failure logs at error; cancellation logs at debug

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=deploy-safety` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=export.processor` passes
- [ ] `pnpm --filter @tinyops/api lint` passes

#### Manual Verification:
- [ ] Simulate BullMQ health queue failure — error appears in logs AND org gets notification
- [ ] Trigger export with R2 connectivity disabled — error log (not debug) appears

---

## Phase 3: JSONB Validation + Safe Fallbacks (P2)

### Overview
Add runtime validation to all JSONB access points. Approval settings get a restrictive fallback. Admin notifications fire on any auto-repair.

### Implementation:

#### 1. Policy Webhook Service — Type Guards on Alert Config
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts`
**Lines**: 491-503

**Dependency change:** Inject `NotificationsService` into `PolicyWebhookService` constructor. The service currently injects only Redis and EventEmitter2. Add `private readonly notificationsService: NotificationsService` to the constructor and update the module providers accordingly.

**Current code:**
```typescript
return row?.config ?? { failureThreshold: 3, commitStatusOnFailure: true, escalationThreshold: 5 };
```

**Change to:**
```typescript
const defaults = { failureThreshold: 3, commitStatusOnFailure: true, escalationThreshold: 5 };
const raw = row?.config;
if (!raw || typeof raw !== 'object') return defaults;

const config = raw as Record<string, unknown>;
const failureThreshold = typeof config.failureThreshold === 'number' && Number.isFinite(config.failureThreshold)
  ? Math.max(1, Math.min(config.failureThreshold, 100))
  : defaults.failureThreshold;
const commitStatusOnFailure = typeof config.commitStatusOnFailure === 'boolean'
  ? config.commitStatusOnFailure
  : defaults.commitStatusOnFailure;
const escalationThreshold = typeof config.escalationThreshold === 'number' && Number.isFinite(config.escalationThreshold)
  ? Math.max(1, Math.min(config.escalationThreshold, 100))
  : defaults.escalationThreshold;

const validated = { failureThreshold, commitStatusOnFailure, escalationThreshold };

const wasRepaired = failureThreshold !== config.failureThreshold
  || commitStatusOnFailure !== config.commitStatusOnFailure
  || escalationThreshold !== config.escalationThreshold;

if (wasRepaired) {
  log.error({ orgId, raw, validated }, 'policyAlertConfig contained invalid fields — using validated values');
  this.notificationsService.notify({
    orgId,
    category: 'system_alerts',
    title: 'Policy alert configuration corrected',
    body: `Your policy alert settings contained invalid values (e.g., non-numeric thresholds) and were corrected to safe defaults. This was caused by a data formatting issue, not a security breach. Previous: ${JSON.stringify(raw)}. Current: ${JSON.stringify(validated)}.`,
    actionUrl: '/settings?tab=policies',
    suppressionKey: `alert-config-repair:${orgId}`,
    suppressionWindowMs: 24 * 60 * 60 * 1000,
  }).catch((err) => {
    log.error({ err, orgId }, 'Failed to send alert-config-repair notification');
  });
}

return validated;
```

#### 2. Team Service — Restrictive Approval Settings Fallback
**File**: `apps/api/src/modules/team/team.service.ts`
**Lines**: 968-976

**Dependency note:** `NotificationsService` is already injected in `team.service.ts`. No new dependencies needed.

**Schema reference:** The Drizzle `$type<>` for `approvalSettings` is:
```typescript
{ requireApproval?: boolean; approvalActions?: string[]; expiryHours?: number } | null
```
Note: there is NO `minApprovers` field in the schema. All fields are optional.

**Current code:**
```typescript
return (org?.approvalSettings as Record<string, unknown>) ?? null;
```

**Change to:**
```typescript
const raw = org?.approvalSettings;

if (raw === null || raw === undefined) return null;

if (typeof raw !== 'object' || Array.isArray(raw)) {
  log.error({ orgId, raw }, 'approvalSettings JSONB corrupt — falling back to restrictive default');
  this.notifyApprovalSettingsRepaired(orgId, raw);
  return { requireApproval: true };
}

const settings = raw as Record<string, unknown>;

// Validate each optional field independently — only flag truly corrupted types
const validated: Record<string, unknown> = {};
let wasRepaired = false;

// requireApproval: must be boolean if present
if ('requireApproval' in settings) {
  if (typeof settings.requireApproval === 'boolean') {
    validated.requireApproval = settings.requireApproval;
  } else {
    wasRepaired = true;
    validated.requireApproval = true; // Restrictive fallback for this field only
  }
}

// approvalActions: must be string[] if present
if ('approvalActions' in settings) {
  if (Array.isArray(settings.approvalActions) && settings.approvalActions.every((a) => typeof a === 'string')) {
    validated.approvalActions = settings.approvalActions;
  } else {
    wasRepaired = true;
    // Omit corrupted approvalActions — don't destroy the field with a wrong default
  }
}

// expiryHours: must be number if present
if ('expiryHours' in settings) {
  if (typeof settings.expiryHours === 'number' && Number.isFinite(settings.expiryHours)) {
    validated.expiryHours = settings.expiryHours;
  } else {
    wasRepaired = true;
    // Omit corrupted expiryHours — use system default
  }
}

if (wasRepaired) {
  log.error({ orgId, raw, validated }, 'approvalSettings had invalid field types — using validated values');
  this.notifyApprovalSettingsRepaired(orgId, raw);
}

return Object.keys(validated).length > 0 ? validated : null;
```

**Critical design note:** Each field is validated independently. A corrupt `expiryHours` does NOT trigger a restrictive override of `requireApproval` or destroy `approvalActions`. Only the corrupted field is repaired/omitted. This prevents false-positive "repaired" triggers for valid data that simply doesn't include optional fields (e.g., a valid config of `{ requireApproval: true, approvalActions: ['merge'] }` with no `expiryHours` is NOT invalid — it's just using defaults).

**Add private helper method:**
```typescript
private notifyApprovalSettingsRepaired(orgId: string, previousValue: unknown): void {
  this.notificationsService.notify({
    orgId,
    category: 'security',
    title: 'Approval settings auto-repaired',
    body: `Your approval workflow configuration contained invalid data. Only the corrupted fields were corrected — valid settings were preserved. This was caused by a data formatting issue, not a security breach. Check Settings to review current values. Previous raw value: ${JSON.stringify(previousValue)}.`,
    actionUrl: '/settings?tab=team',
    suppressionKey: `approval-repair:${orgId}`,
    suppressionWindowMs: 24 * 60 * 60 * 1000,
  }).catch((err) => {
    log.error({ err, orgId }, 'Failed to send approval-repair notification');
  });
}
```

#### 3. PR Health Service — Validated conditionConfig Access
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts`
**Line**: 1184

**Current code:**
```typescript
repo: (packRules[0]?.conditionConfig as Record<string, unknown>)?.repo ?? null,
```

**Change to:**
```typescript
repo: this.extractConditionRepo(packRules[0]?.conditionConfig),
```

**Add private helper method:**
```typescript
private extractConditionRepo(config: unknown): string | null {
  if (config == null || typeof config !== 'object' || Array.isArray(config)) return null;
  const repo = (config as Record<string, unknown>).repo;
  return typeof repo === 'string' ? repo : null;
}
```

#### 4. Action Service — Template Path Blocklist
**File**: `apps/api/src/modules/engine/action.service.ts`
**Lines**: 41-48

**Current code:**
```typescript
private getContextValue(path: string, context: TemplateContext): unknown {
  const keys = path.split('.');
  let current: unknown = context;
  for (const key of keys) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
```

**Change to:**
```typescript
private static readonly BLOCKED_SEGMENTS = new Set([
  '__proto__', 'constructor', 'prototype',
  '__definegetter__', '__definesetter__',
  '__lookupgetter__', '__lookupsetter__',
  'tostring', 'valueof',
]);

private getContextValue(path: string, context: TemplateContext): unknown {
  const keys = path.split('.');
  let current: unknown = context;
  for (const key of keys) {
    if (ActionService.BLOCKED_SEGMENTS.has(key.toLowerCase())) return undefined;
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}
```

Note: The blocklist is stored in lowercase and the check uses `key.toLowerCase()` for case-insensitive matching. This ensures `{{__PROTO__}}`, `{{Constructor}}`, etc. are all blocked consistently with the frontend regex (which uses the `i` flag).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `policy-webhook.service.spec.ts`: `getAlertConfig()` with corrupted JSONB returns validated defaults + calls `notificationsService.notify()` with `system_alerts` category
- `policy-webhook.service.spec.ts`: `getAlertConfig()` with `failureThreshold: "banana"` returns numeric default (3)
- `policy-webhook.service.spec.ts`: `getAlertConfig()` with valid data passes through WITHOUT notification (no false positive from comparison)
- `team.service.spec.ts`: Fully corrupt `approvalSettings` (non-object, e.g., `"banana"`) returns `{ requireApproval: true }` + calls `notificationsService.notify()` with `security` category
- `team.service.spec.ts`: Partially corrupt `{ requireApproval: "yes", approvalActions: ["merge"] }` preserves valid `approvalActions`, repairs only `requireApproval` to `true`
- `team.service.spec.ts`: Valid `{ requireApproval: true, approvalActions: ["merge"], expiryHours: 24 }` passes through unchanged, no notification fired
- `team.service.spec.ts`: Valid `{ requireApproval: false }` (no optional fields) passes through unchanged — missing optional fields do NOT trigger repair
- `team.service.spec.ts`: `null` approvalSettings returns `null` (no notification — null means "not configured")
- `team.service.spec.ts`: Notification body includes previous corrupt value for admin reference
- `pr-health.service.spec.ts`: `extractConditionRepo` with non-object returns null
- `pr-health.service.spec.ts`: `extractConditionRepo` with `{ repo: 123 }` returns null
- `action.service.spec.ts`: `{{__proto__.polluted}}` resolves to raw template text (unchanged)
- `action.service.spec.ts`: `{{constructor.name}}` resolves to raw template text
- `action.service.spec.ts`: `{{__PROTO__.x}}` blocked (case-insensitive check)
- `action.service.spec.ts`: `{{org.name}}` still resolves correctly
- `action.service.spec.ts`: `{{deep.__proto__.hack}}` blocked at second segment
- `action.service.spec.ts`: `{{toString}}` and `{{valueOf}}` blocked

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=policy-webhook` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=team.service` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=pr-health` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=action.service` passes
- [ ] `pnpm --filter @tinyops/api lint` passes

#### Manual Verification:
- [ ] Manually corrupt `policyAlertConfig` JSONB in DB — verify endpoint returns safe defaults
- [ ] Manually corrupt `approvalSettings` — verify approval workflows still require approval (not disabled)
- [ ] Template with `{{__proto__.constructor}}` renders as literal text `{{__proto__.constructor}}`

---

## Phase 4: Unsubscribe Token Hardening + Page Scoping

### Overview
Shorten token TTL for new tokens, add category scoping to unsubscribe links, redesign the unsubscribe page to show only the triggering category, and add an expired-token recovery flow.

### Implementation:

#### 1. App Config — Add Token TTL Constant
**File**: `apps/api/src/common/app-config.ts`

Add a getter to the `appConfig` object (following the existing getter-function pattern used by `frontendUrl`, `apiUrl`, etc.):
```typescript
get unsubscribeTokenTtlMs(): number {
  return 30 * 24 * 60 * 60 * 1000; // 30 days
},
```

#### 1b. Notifications Service — Use Config TTL
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Lines**: ~1218

**Current code:**
```typescript
const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
```

**Change to:**
```typescript
const expiresAt = new Date(Date.now() + appConfig.unsubscribeTokenTtlMs);
```

Existing tokens with old TTL are grandfathered (no migration needed — they already have `expiresAt` set in DB).

#### 2a. Unsubscribe Controller — Distinguish Expired from Invalid Tokens
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`

The existing `resolveToken()` method returns 404 for both invalid AND expired tokens. We need to distinguish them so the frontend can show the "Send me a new link" recovery UI for expired tokens.

**Change `resolveToken()` to:**
```typescript
private async resolveToken(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) {
    throw new AppException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid token format',
      status: HttpStatus.BAD_REQUEST,
      recoverable: false,
    });
  }
  const db = getDb();
  const [row] = await db
    .select()
    .from(unsubscribeTokens)
    .where(eq(unsubscribeTokens.token, token))
    .limit(1);

  if (!row) {
    throw new AppException({
      code: 'NOT_FOUND',
      message: 'Token not found',
      status: HttpStatus.NOT_FOUND,
      recoverable: false,
    });
  }

  if (row.expiresAt && row.expiresAt < new Date()) {
    throw new AppException({
      code: 'TOKEN_EXPIRED',
      message: 'Token expired',
      status: HttpStatus.GONE, // 410
      recoverable: true,
      recoveryHint: 'Request a new unsubscribe link',
    });
  }

  return { userId: row.userId, orgId: row.orgId, expiresAt: row.expiresAt };
}
```

This returns 410 (Gone) for expired tokens, 404 for nonexistent ones, and 400 for malformed tokens. The frontend can show the resend UI on 410 and the generic "invalid link" message on 404.

**Import changes:** Add `Query` to the `@nestjs/common` imports. Add `AppException` from `../../common/app-exception`. The controller already imports `HttpStatus`. Remove unused `BadRequestException` import since we now use `AppException`.

**Dependency injection change:** Add Redis injection to the constructor for the resend rate limit:
```typescript
constructor(
  private readonly notificationsService: NotificationsService,
  private readonly suppressionService: SuppressionService,
  private readonly emailQueueService: EmailQueueService,
  @Inject('REDIS') private readonly redis: Redis | null,
) {}
```
Add `Inject` to `@nestjs/common` imports and `Redis` type from `ioredis`.

#### 2b. Unsubscribe Controller — Scope Response by Category
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Lines**: 37-45

**Current code:**
```typescript
@Get(':token')
async getPreferences(@Param('token') token: string) {
  const resolved = await this.resolveToken(token);
  const preferences = await this.notificationsService.getAllPreferences(
    resolved.userId,
    resolved.orgId,
  );
  return { preferences, expiresAt: resolved.expiresAt };
}
```

**Change to:**
```typescript
@Get(':token')
async getPreferences(
  @Param('token') token: string,
  @Query('c') category?: string,
) {
  const resolved = await this.resolveToken(token);
  const preferences = await this.notificationsService.getAllPreferences(
    resolved.userId,
    resolved.orgId,
  );

  if (category) {
    const scoped = preferences.filter((p) => p.category === category);
    return { preferences: scoped, category, scopedView: true, expiresAt: resolved.expiresAt };
  }

  return { preferences, scopedView: false, expiresAt: resolved.expiresAt };
}
```

#### 3. Unsubscribe Controller — Resend Token Endpoint
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`

**Add new endpoint:**

Note: The existing `UnsubscribeThrottleGuard` is applied at the controller class level (20 req/min). This already covers the resend endpoint. For the additional 2-per-5-min stricter limit, add a Redis-based check inside the handler (this codebase does NOT use `@nestjs/throttler`; it uses custom guards).

**CRITICAL**: The `emailQueueService.queueEmail()` `to` field expects an **email address string**, NOT a userId. We must fetch the user's email first.

```typescript
@Post(':token/resend')
async resendToken(@Param('token') token: string) {
  // QR-007: Validate token format before DB query
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return { sent: true }; // Always return true to prevent enumeration
  }

  // Stricter rate limit for resend: 2 per 5 min per token (Redis-based)
  if (this.redis) {
    const key = `resend-limit:${token.slice(0, 16)}`;
    const count = await this.redis.incr(key).catch(() => 0);
    if (count === 1) await this.redis.expire(key, 300).catch(() => void 0); // QR-009: intentional
    if (count > 2) {
      throw new AppException({
        code: 'RATE_LIMITED',
        message: 'Too many resend requests',
        status: HttpStatus.TOO_MANY_REQUESTS,
        recoverable: true,
        recoveryHint: 'Try again in a few minutes',
      });
    }
  }

  const db = getDb();
  const [expired] = await db
    .select({ userId: unsubscribeTokens.userId, orgId: unsubscribeTokens.orgId })
    .from(unsubscribeTokens)
    .where(eq(unsubscribeTokens.token, token))
    .limit(1);

  if (!expired) {
    return { sent: true }; // Always return true to prevent token enumeration
  }

  // Fetch user email (queueEmail expects an email string, NOT userId)
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, expired.userId))
    .limit(1);

  if (!user?.email) {
    return { sent: true }; // User deleted or no email — prevent enumeration
  }

  // Delete ONLY the expired token (not all tokens for this user)
  await db
    .delete(unsubscribeTokens)
    .where(eq(unsubscribeTokens.token, token))
    .catch(() => void 0); // QR-009: intentional — cleanup is best-effort

  // Generate fresh token (TTL from appConfig)
  const newToken = await this.notificationsService.getOrCreateUnsubscribeToken(
    expired.userId,
    expired.orgId,
  );

  await this.emailQueueService.queueEmail({
    to: user.email,
    subject: 'Your new unsubscribe link',
    templateId: 'unsubscribe-link-refresh',
    data: { token: newToken, frontendUrl: appConfig.frontendUrl },
    notificationId: null,
  });

  return { sent: true };
}
```

**Security notes:**
- Always returns `{ sent: true }` regardless of token validity — prevents enumeration attacks
- Token format validated with hex regex before DB query (QR-007)
- Fetches user email from DB (NOT passing userId to `to:` field — `queueEmail` requires an email string)
- Only deletes the specific expired token, NOT all tokens for the user (prevents destroying valid tokens for other orgs)
- Stricter rate limit (2 per 5 min per token prefix) via Redis INCR — the existing `UnsubscribeThrottleGuard` (20/min) also applies at controller level
- Uses `emailQueueService.queueEmail()` (correct method name) with required fields
- Rate limit throws `AppException` (consistent with codebase pattern, not `HttpException`)

**Required**: Create email template `unsubscribe-link-refresh` in `packages/email/src/templates/` with a simple "Click here to manage your preferences" message containing the new unsubscribe URL.

#### 4. Email Templates — Include Category in Unsubscribe URLs
**File**: `apps/api/src/modules/notifications/notifications.service.ts` — find the `notifyRecipient()` or equivalent method where `unsubscribeUrl` is constructed.

The unsubscribe URL is generated when sending email notifications. In `notifyRecipient()`, the variable `category` is in local scope (passed as a parameter from the parent `notify()` method). The URL is built at ~line 286:
```typescript
unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubToken}`;
```

**Change to:**
```typescript
unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubToken}?c=${category}`;
```

Note: The variable is `category` (local scope), NOT `notification.category`. It comes from the destructured `params` in `notify()` and is passed down to `notifyRecipient()`.

This ensures every email's unsubscribe link includes the category context, allowing the scoped view to work. Existing emails in inboxes will have old-format URLs (no `?c=`), which is handled by the legacy flow (one-click unsubscribe-all).

**Digest emails:** The digest processor (`digest.processor.ts`) independently builds unsubscribe URLs. Digest emails aggregate multiple categories, so the legacy "unsubscribe all" flow is appropriate for them. Do NOT add `?c=` to digest unsubscribe links — the legacy flow ("Unsubscribe from all") is the correct UX for aggregated emails.

#### 5. Unsubscribe Page — Scoped View
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`

**Major changes:**
- Read `searchParams.c` (category query param)
- If `c` param present AND response has `scopedView: true`:
  - Show only the triggering category toggle prominently
  - Show "Manage all notification preferences" link that requires sign-in
  - Don't render the full 14-category list
- If no `c` param (legacy link):
  - Show ONLY a one-click "Unsubscribe from all emails" button (CAN-SPAM/GDPR compliance — must allow unsubscribe without auth)
  - Show "Sign in for granular control" as a secondary option
  - Do NOT show the full 14-category toggle list (reduces info disclosure while preserving unsubscribe capability)

**Scoped view wireframe (with `?c=` param):**
```tsx
{scopedView && focusCategory ? (
  <div className="space-y-6">
    <div className="rounded-xl border border-edge bg-surface-secondary p-6">
      <h2 className="text-lg font-medium text-content-primary mb-2">
        {focusCategory.label} emails
      </h2>
      <p className="text-sm text-content-secondary mb-4">
        Currently: {focusCategory.emailFrequency === 'immediate' ? 'Sent immediately' : `${focusCategory.emailFrequency} digest`}
      </p>
      <div className="flex items-center gap-3">
        <button
          onClick={handleUnsubscribe}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-danger/10 text-danger text-sm font-medium hover:bg-danger/20 transition-colors disabled:opacity-50"
        >
          {saving === 'off' ? 'Saving...' : 'Turn off'}
        </button>
        <button
          onClick={handleSwitchToDigest}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-surface-tertiary text-content-secondary text-sm font-medium hover:bg-surface-tertiary/80 transition-colors disabled:opacity-50"
        >
          {saving === 'digest' ? 'Saving...' : 'Get a daily summary instead'}
        </button>
      </div>
      {unsubscribeSuccess && (
        <p className="mt-3 text-sm text-success flex items-center gap-1.5">
          <Check className="w-4 h-4" /> Done. You will no longer receive {focusCategory.label} emails.
          You can re-enable them anytime in Settings.
        </p>
      )}
    </div>
    <p className="text-xs text-content-tertiary text-center">
      Want to manage all preferences?{' '}
      <a href="/login?redirect=/settings?tab=notifications" className="text-accent hover:underline">
        Sign in to Settings
      </a>
    </p>
  </div>
) : (
  /* Legacy flow: no ?c= param — provide one-click unsubscribe-all for CAN-SPAM compliance */
  <div className="text-center space-y-6">
    <div className="rounded-xl border border-edge bg-surface-secondary p-6 space-y-4">
      <h2 className="text-lg font-medium text-content-primary">
        Unsubscribe from all emails
      </h2>
      <p className="text-sm text-content-secondary">
        This will turn off all email notifications from TinyOps.
        You can re-enable them anytime by signing in.
      </p>
      <button
        onClick={handleUnsubscribeAll}
        className="px-4 py-2 rounded-lg bg-danger/10 text-danger text-sm font-medium hover:bg-danger/20 transition-colors"
      >
        Unsubscribe from all
      </button>
      {bulkSuccess && (
        <p className="text-sm text-success flex items-center justify-center gap-1.5">
          <Check className="w-4 h-4" /> Done. All email notifications turned off.
        </p>
      )}
    </div>
    <p className="text-xs text-content-tertiary">
      Want granular control?{' '}
      <a href="/login?redirect=/settings?tab=notifications" className="text-accent hover:underline">
        Sign in for per-category preferences
      </a>
    </p>
  </div>
)}
```

**Button styling note:** Uses inline-styled buttons matching the existing unsubscribe page pattern (raw `<button>` with Tailwind classes) rather than the `<Button>` component, for consistency within this page. The existing toggles and "Unsubscribe from all" on the current page use the same raw button approach.

#### 6. Expired Token Page + Frontend Fetch Modification
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`

**Modify the existing fetch logic** to handle 410 separately from 404. The current code only handles 404 (shows "invalid link"). Add 410 handling:

```typescript
const res = await fetch(`${apiBase}/api/unsubscribe/${token}${categoryParam ? `?c=${categoryParam}` : ''}`);
if (res.status === 410) {
  setTokenExpired(true);
  return;
}
if (!res.ok) {
  setError('invalid'); // 404, 400, network errors
  return;
}
const data = await res.json();
// ... existing success handling
```

When the API returns 410 (expired token), show recovery UI with full state handling:

```tsx
{tokenExpired && (
  <div className="text-center space-y-4">
    <div className="mx-auto w-12 h-12 rounded-full bg-warning/10 flex items-center justify-center">
      <Clock className="w-6 h-6 text-warning" />
    </div>
    <h2 className="text-lg font-medium text-content-primary">This link is no longer active</h2>
    <p className="text-sm text-content-secondary">
      For your security, unsubscribe links expire periodically.
    </p>

    {!resent && !resendError && (
      <button
        onClick={handleResendLink}
        disabled={resending}
        className="px-4 py-2 rounded-lg bg-accent/10 text-accent text-sm font-medium hover:bg-accent/20 transition-colors disabled:opacity-50"
      >
        {resending ? 'Sending...' : 'Send me a new link'}
      </button>
    )}

    {resent && (
      <p className="text-sm text-success flex items-center justify-center gap-1.5">
        <Check className="w-4 h-4" />
        Done! Check your inbox for a fresh unsubscribe link.
      </p>
    )}

    {resendError && (
      <div className="space-y-2">
        {resendError === 'rate_limited' ? (
          <p className="text-xs text-warning">
            You can request a new link again in a few minutes.
          </p>
        ) : (
          <p className="text-xs text-danger">
            Could not send a new link. Try again in a few minutes, or sign in to manage preferences.
          </p>
        )}
      </div>
    )}

    <p className="text-xs text-content-tertiary pt-2">
      Or{' '}
      <a href="/login?redirect=/settings?tab=notifications" className="text-accent hover:underline">
        sign in to manage preferences directly
      </a>
    </p>
  </div>
)}
```

**Error handling for resend:**
```typescript
const handleResendLink = async () => {
  setResending(true);
  setResendError(null);
  try {
    const res = await fetch(`${apiBase}/api/unsubscribe/${token}/resend`, { method: 'POST' });
    if (res.status === 429) {
      setResendError('rate_limited');
    } else if (!res.ok) {
      setResendError('network');
    } else {
      setResent(true);
    }
  } catch {
    setResendError('network');
  } finally {
    setResending(false);
  }
};
```

**Note:** The expiry message says "periodically" rather than "after 30 days" — this avoids confusion for users whose old tokens (365-day TTL) expire at different intervals than new ones. The generic language is accurate for both cases.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `unsubscribe.controller.spec.ts`: GET with `?c=deploy_safety` returns only that category with `scopedView: true`
- `unsubscribe.controller.spec.ts`: GET without `?c` returns full preferences with `scopedView: false`
- `unsubscribe.controller.spec.ts`: POST resend with valid expired token returns `{ sent: true }` + fetches user email + queues email with correct `to` address + deletes only the expired token
- `unsubscribe.controller.spec.ts`: POST resend with invalid (non-hex) token returns `{ sent: true }` (no DB query, no email — prevents enumeration)
- `unsubscribe.controller.spec.ts`: POST resend with non-existent token returns `{ sent: true }` (prevents enumeration)
- `unsubscribe.controller.spec.ts`: POST resend validates token format (QR-007 — rejects non-hex before DB)
- `unsubscribe.controller.spec.ts`: POST resend with valid token but deleted user returns `{ sent: true }` (no email sent, no error exposed)
- `unsubscribe.controller.spec.ts`: Expired token throws `AppException` with status 410 and `recoverable: true`
- `unsubscribe.controller.spec.ts`: Rate limit throws `AppException` with `RATE_LIMITED` code (not HttpException)
- `notifications.service.spec.ts`: New tokens get TTL from `appConfig.unsubscribeTokenTtlMs`

#### Integration Tests:
- End-to-end: Generate token → fetch with `?c=cost_guard` → returns 1 preference
- End-to-end: Resend flow — create expired token → POST resend → verify old token deleted + user email looked up + new email queued to correct address (not userId)
- End-to-end: Legacy unsubscribe (no `?c=`) → page renders "Unsubscribe from all" button → clicking it disables all categories

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=unsubscribe` passes
- [ ] `pnpm --filter @tinyops/api test -- --testPathPattern=notifications.service` passes
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds (no TS errors)

#### Manual Verification:
- [ ] Visit `/unsubscribe/{token}?c=deploy_safety` — only deploy safety shown with "Turn off" and "Get a daily summary instead" buttons
- [ ] Click "Turn off" — success message appears: "Done. You will no longer receive Deploy Safety emails."
- [ ] Visit `/unsubscribe/{token}` (no param, legacy) — "Unsubscribe from all" button shown (CAN-SPAM compliant), no 14-category list
- [ ] Click "Unsubscribe from all" on legacy page — success confirmation appears
- [ ] Expired token shows "Send me a new link" button, handles success/error/rate-limit states
- [ ] New unsubscribe links in emails include `?c=` param
- [ ] Rate limit on resend: clicking more than 2 times in 5 min shows rate limit message

---

## Phase 5: Frontend — Deploy Health Visibility + InlineStatusBanner + Template Guardrails

### Overview
Add health check status indicator to SafeToDeployBanner, create shared InlineStatusBanner component, and add template path validation in the rule editor.

### Implementation:

#### 1. Extend InlineError Component with Severity Variants
**File**: `apps/web/src/components/ui/inline-error.tsx` (EXTEND existing)

Rather than creating a parallel `InlineStatusBanner` component, extend the existing `InlineError` with a `severity` prop to support all 4 levels. This avoids component fragmentation.

**Add new exported variant:**
```tsx
import { AlertTriangle, XCircle, CloudOff, Info, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';

type Severity = 'critical' | 'warning' | 'degraded' | 'info';

interface InlineStatusBannerProps {
  severity: Severity;
  title: string;
  detail?: string;
  actions?: Array<{ label: string; onClick?: () => void; href?: string }>;
  dismissible?: boolean;
  dismissKey?: string; // Persists dismissal to localStorage with TTL
  dismissTtlMs?: number; // How long dismissal persists (default: 1 hour)
  onDismiss?: () => void;
}

const severityConfig: Record<Severity, { bg: string; border: string; icon: typeof AlertTriangle; iconColor: string; role: 'alert' | 'status' }> = {
  critical: { bg: 'bg-danger/5', border: 'border-danger/20', icon: XCircle, iconColor: 'text-danger', role: 'alert' },
  warning: { bg: 'bg-warning/5', border: 'border-warning/20', icon: AlertTriangle, iconColor: 'text-warning', role: 'alert' },
  degraded: { bg: 'bg-surface-tertiary/50', border: 'border-edge', icon: CloudOff, iconColor: 'text-content-tertiary', role: 'status' },
  info: { bg: 'bg-accent/5', border: 'border-accent/20', icon: Info, iconColor: 'text-accent', role: 'status' },
};

export function InlineStatusBanner({ severity, title, detail, actions, dismissible, dismissKey, dismissTtlMs = 3600000, onDismiss }: InlineStatusBannerProps) {
  const shouldReduceMotion = useReducedMotion();
  const [dismissed, setDismissed] = useState(false);

  // Hydration-safe localStorage check (Next.js SSR compatibility)
  useEffect(() => {
    if (!dismissKey || typeof window === 'undefined') return;
    const stored = localStorage.getItem(`banner-dismissed:${dismissKey}`);
    if (stored && Date.now() < Number(stored)) {
      setDismissed(true);
    }
  }, [dismissKey]);

  const config = severityConfig[severity];
  const Icon = config.icon;

  const handleDismiss = useCallback(() => {
    setDismissed(true);
    if (dismissKey) {
      localStorage.setItem(`banner-dismissed:${dismissKey}`, String(Date.now() + dismissTtlMs));
    }
    onDismiss?.();
  }, [dismissKey, dismissTtlMs, onDismiss]);

  if (dismissed) return null;

  return (
    <AnimatePresence>
      <motion.div
        role={config.role}
        aria-live={config.role === 'alert' ? 'assertive' : 'polite'}
        initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
        className={`rounded-lg border ${config.border} ${config.bg} p-4`}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 shrink-0" aria-hidden="true">
            <Icon className={`w-4 h-4 ${config.iconColor}`} />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-content-primary">{title}</p>
            {detail && <p className="text-xs text-content-secondary mt-1">{detail}</p>}
            {actions && actions.length > 0 && (
              <div className="flex items-center gap-3 mt-2">
                {actions.map((action) =>
                  action.href ? (
                    <a key={action.label} href={action.href} className="text-xs text-accent hover:underline font-medium">
                      {action.label}
                    </a>
                  ) : (
                    <button key={action.label} onClick={action.onClick} className="text-xs text-accent hover:underline font-medium">
                      {action.label}
                    </button>
                  ),
                )}
              </div>
            )}
          </div>
          {dismissible && (
            <button
              onClick={handleDismiss}
              aria-label="Dismiss notification"
              className="shrink-0 text-content-tertiary hover:text-content-secondary"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
```

**Key design decisions:**
- `useReducedMotion()` respects OS accessibility preference — disables Y translation, keeps opacity fade only
- `role="alert"` + `aria-live="assertive"` for critical/warning; `role="status"` + `aria-live="polite"` for degraded/info
- Dismiss button has `aria-label="Dismiss notification"` for screen readers
- `dismissKey` prop enables localStorage persistence — banner stays dismissed across page navigations until TTL expires
- Icon marked `aria-hidden="true"` since severity is communicated through text and ARIA role
- Component lives in the existing `inline-error.tsx` file as a named export alongside the original `InlineError` component

#### 2. Deploy Safety — Health Check Status Endpoint
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.service.ts` (new method)
**File**: `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts` (modify existing endpoint)

The existing deploy status controller calls `integrationsService.fetchData()` for Vercel deployment data — it does not go through `deploySafetyService`. We need to either:
- (a) Add a new `GET /deploy-safety/health-status` endpoint, OR
- (b) Modify the existing controller to also call `deploySafetyService.getHealthCheckStatus(orgId)` and merge results

**Approach (b)** — Modify the existing deploy-status controller to include health check data:

```typescript
// In the deploy-safety controller's getDeployStatus handler:
const [deployData, healthCheck] = await Promise.all([
  this.integrationsService.fetchData(orgId, 'vercel', 'latest-deploy'),
  this.deploySafetyService.getHealthCheckStatus(orgId),
]);
return { ...deployData, healthCheck };
```

**New service method** in `deploy-safety.service.ts`:

```typescript
interface HealthCheckStatus {
  status: 'healthy' | 'unhealthy' | 'checking' | 'skipped' | 'not_configured';
  lastCheckedAt: string | null;
  lastHealthyAt: string | null;
  responseTimeMs: number | null;
  statusCode: number | null;
  endpoint: string | null;
  failureReason?: string;
}
```

Query the health check job queue for the latest result for this org. If the last enqueue failed (tracked via a Redis flag set in the catch block from Phase 2):
```typescript
const skipped = await this.redis?.get(`health-check-skipped:${orgId}`).catch(() => null);
if (skipped) {
  healthCheck = { status: 'skipped', failureReason: 'enqueue_failed', ...nullFields };
}
```

Set the Redis flag in the enqueue catch block (from Phase 2):
```typescript
} catch (err) {
  log.error({ err, orgId: payload.orgId }, 'Failed to enqueue health check');
  await this.redis?.set(`health-check-skipped:${payload.orgId}`, '1', 'EX', 3600).catch(() => void 0);
  this.notifyHealthCheckSkipped(...); // Method defined in Phase 2
}
```

#### 3. SafeToDeployBanner — HealthCheckPill
**File**: `apps/web/src/components/deploy-safety/safe-to-deploy.tsx`

Add a health check status pill next to the existing CI status indicator. The pill is a `<button>` for keyboard accessibility and toggles the detail section:

```tsx
function HealthCheckPill({ healthCheck, onToggleDetails, detailsOpen }: {
  healthCheck: HealthCheckStatus | null;
  onToggleDetails: () => void;
  detailsOpen: boolean;
}) {
  if (!healthCheck) return null;

  if (healthCheck.status === 'not_configured') {
    return (
      <a
        href="/deploy-safety/settings"
        className="flex items-center gap-1.5 rounded-md bg-surface-tertiary/30 px-2.5 py-1.5 text-xs text-content-tertiary hover:text-accent transition-colors"
      >
        Set up health checks
      </a>
    );
  }

  const statusMap = {
    healthy: { pulse: 'active', label: 'Health: passing', color: 'text-success' },
    unhealthy: { pulse: 'critical', label: 'Health: failing', color: 'text-danger' },
    checking: { pulse: 'warning', label: 'Health: checking...', color: 'text-warning' },
    skipped: { pulse: 'inactive', label: 'Health: not checked', color: 'text-content-tertiary' },
  } as const;

  const config = statusMap[healthCheck.status];
  const hasDetails = healthCheck.status === 'unhealthy' || healthCheck.status === 'skipped';

  return (
    <div aria-live="polite" aria-atomic="true">
      <button
        onClick={hasDetails ? onToggleDetails : undefined}
        aria-expanded={hasDetails ? detailsOpen : undefined}
        disabled={!hasDetails}
        className="flex items-center gap-1.5 rounded-md bg-surface-tertiary/50 px-2.5 py-1.5 disabled:cursor-default hover:bg-surface-tertiary/70 transition-colors"
      >
        <StatusPulse status={config.pulse} />
        <span className={`text-xs ${config.color}`}>{config.label}</span>
        {hasDetails && <ChevronDown className={`w-3 h-3 text-content-tertiary transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />}
      </button>
    </div>
  );
}
```

Add expandable detail section with actionable guidance per state:

```tsx
{(healthCheck?.status === 'unhealthy' || healthCheck?.status === 'skipped') && healthDetailsOpen && (
  <div className="mt-3 rounded-lg bg-surface-tertiary/30 border border-edge/50 p-4 space-y-2">
    {healthCheck.endpoint && (
      <div className="flex items-center gap-2">
        <span className="text-xs text-content-tertiary">Endpoint:</span>
        <code className="text-xs font-mono text-content-secondary truncate">{healthCheck.endpoint}</code>
      </div>
    )}
    {healthCheck.statusCode && (
      <div className="flex items-center gap-2">
        <span className="text-xs text-content-tertiary">Status:</span>
        <span className="text-xs text-content-secondary">{healthCheck.statusCode}</span>
      </div>
    )}
    {healthCheck.lastHealthyAt && (
      <div className="flex items-center gap-2">
        <span className="text-xs text-content-tertiary">Last healthy:</span>
        <span className="text-xs text-content-secondary">{formatRelativeTime(healthCheck.lastHealthyAt)}</span>
      </div>
    )}

    {healthCheck.status === 'skipped' && (
      <InlineStatusBanner
        severity="degraded"
        title="Post-deploy health check did not run"
        detail="This does NOT mean your deploy failed. It means our automatic verification did not run. You can check manually below."
        dismissKey={`health-skipped:${orgId}`}
        dismissTtlMs={3600000}
        actions={[
          { label: 'Check my site now', href: healthCheck.endpoint ?? undefined },
          { label: 'Configure health checks', href: '/deploy-safety/settings' },
        ]}
      />
    )}

    {healthCheck.status === 'unhealthy' && (
      <InlineStatusBanner
        severity="warning"
        title="Health check is failing"
        detail={`Endpoint returned ${healthCheck.statusCode ?? 'no response'}. Your app may be experiencing issues.`}
        actions={[
          { label: 'Rollback to last healthy deploy', onClick: handleRollback },
          { label: 'View deployment logs', href: vercelDeployUrl ?? undefined },
          { label: 'Re-run health check', onClick: handleManualCheck },
        ]}
      />
    )}
  </div>
)}
```

**Key UX decisions:**
- `not_configured` shows a subtle link to set up health checks (progressive disclosure, not hidden)
- Pill is a `<button>` with `aria-expanded` for keyboard/screen reader accessibility
- `aria-live="polite"` wrapper announces state changes to screen readers
- `unhealthy` state includes actionable options: rollback, view logs, re-run check
- `skipped` state reassures user ("does NOT mean deploy failed") and offers manual verification
- `handleManualCheck` triggers a one-off health check via the deploy-safety API (POST /deploy-safety/check)

#### 4. Template Editor — Path Validation
**File**: `apps/web/src/components/rule-builder/action-picker.tsx`

Add client-side template validation for the message/body text fields:

```typescript
const BLOCKED_TEMPLATE_PATTERNS = /\{\{[^}]*(?:__proto__|constructor|prototype|__defineGetter__|__defineSetter__|__lookupGetter__|__lookupSetter__)[^}]*\}\}/gi;

function validateTemplateString(template: string): Array<{ path: string; position: number }> {
  const warnings: Array<{ path: string; position: number }> = [];
  let match: RegExpExecArray | null;
  BLOCKED_TEMPLATE_PATTERNS.lastIndex = 0;
  while ((match = BLOCKED_TEMPLATE_PATTERNS.exec(template)) !== null) {
    const path = match[0].replace(/\{\{|\}\}/g, '').trim();
    warnings.push({ path, position: match.index });
  }
  return warnings;
}
```

Display inline warning below the template textarea when blocked paths are detected:

```tsx
{templateWarnings.length > 0 && (
  <InlineStatusBanner
    severity="warning"
    title={`"${templateWarnings[0].path}" is not a valid template variable`}
    detail="Available paths: event.*, repo.*, org.*, user.*, condition.*"
    dismissible
  />
)}
```

**Validation timing:** Debounce at 500ms after last keystroke OR validate on blur — NOT on every keystroke. This prevents visual jank during active typing:

```typescript
const [templateWarnings, setTemplateWarnings] = useState<Array<{ path: string; position: number }>>([]);
const validateTimeoutRef = useRef<NodeJS.Timeout | null>(null);

const handleTemplateChange = (value: string) => {
  setTemplateValue(value);
  if (validateTimeoutRef.current) clearTimeout(validateTimeoutRef.current);
  validateTimeoutRef.current = setTimeout(() => {
    setTemplateWarnings(validateTemplateString(value));
  }, 500);
};

const handleTemplateBlur = () => {
  if (validateTimeoutRef.current) clearTimeout(validateTimeoutRef.current);
  setTemplateWarnings(validateTemplateString(templateValue));
};
```

Show warnings but do NOT block save (backend is the security boundary). If a user saves despite the warning, the blocked path renders as literal text `{{constructor.name}}` in the output — which is the existing behavior for unresolved variables. The rule execution log will show "Template variable 'constructor.name' could not be resolved" so the user can understand why output is incomplete.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `InlineStatusBanner`: Renders all 4 severity levels with correct ARIA roles (`role="alert"` for critical/warning, `role="status"` for degraded/info)
- `InlineStatusBanner`: Dismissible variant hides on click and persists to localStorage when `dismissKey` provided
- `InlineStatusBanner`: Respects persisted dismissal on re-render (reads localStorage)
- `InlineStatusBanner`: Actions render as links (href) or buttons (onClick)
- `InlineStatusBanner`: Dismiss button has `aria-label="Dismiss notification"`
- `HealthCheckPill`: Shows "Set up health checks" link for `not_configured` (not null)
- `HealthCheckPill`: Renders correct status label, color, and `aria-expanded` for each state
- `HealthCheckPill`: Clicking pill with unhealthy/skipped status toggles details (`aria-expanded` changes)
- `HealthCheckPill`: Pill is disabled (not clickable) for healthy/checking states
- `validateTemplateString`: Catches `__proto__`, `constructor`, nested blocked paths (case-insensitive)
- `validateTemplateString`: Allows valid paths like `event.author`, `org.name`
- `validateTemplateString`: Does not trigger on partial typing (tested via debounce integration)

#### Integration Tests:
- SafeToDeployBanner with health check data renders pill + expandable details
- Action picker with blocked template path shows warning banner

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web test` passes (component tests)

#### Manual Verification:
- [ ] SafeToDeployBanner shows green "Health: passing" pill when healthy
- [ ] SafeToDeployBanner shows "Health: not checked" with expandable detail when skipped
- [ ] Template editor shows inline warning when typing `{{__proto__.x}}`
- [ ] Template editor allows normal paths without warning
- [ ] InlineStatusBanner animates in/out correctly

---

## Testing Strategy

Tests are **TDD** — written alongside or before implementation, not after. Each phase above includes its own test specifications. A phase is not complete until its tests pass.

**Test patterns to follow:**
- Backend: Jest + NestJS Test module with mocked dependencies
- Frontend: Vitest + React Testing Library
- Use existing test patterns in `*.spec.ts` files as templates
- Mock Redis with `ioredis-mock` or manual mock
- Mock `NotificationsService.notify()` to verify notification calls (category, body, suppressionKey)
- Mock localStorage for InlineStatusBanner dismissal persistence tests

## Performance Considerations

- Template blocklist check (`Set.has()`) is O(1) per path segment — negligible overhead
- JSONB validation adds ~1 comparison per field — no measurable impact
- Redis `DEL` on corrupted key is async and non-blocking to the response
- Health check status lookup adds 1 Redis GET to the deploy-status poll — within existing latency budget
- InlineStatusBanner uses Framer Motion `AnimatePresence` — ensure `layout` prop is NOT set to avoid layout thrashing

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops in this implementation |
| QR-002: All queries must have limits | Yes | All new queries use `.limit(1)` (token lookup, org lookup) |
| QR-003: No raw parseInt | No | No parseInt usage in this plan |
| QR-004: JSONB columns must have typed access | **Yes — this is the primary fix** | Every JSONB access gets type guards or `typeof` validation |
| QR-005: Rate limiting must fail closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency must respect TTL | No | No dedup changes |
| QR-007: Token validation must check format | Yes | Existing hex regex check preserved in unsubscribe controller |
| QR-008: Public endpoints must have rate limiting | Yes | New resend endpoint uses Redis-based INCR rate limit (2 per 5 min per token prefix) + inherits controller-level `UnsubscribeThrottleGuard` (20/min) |
| QR-009: Fire-and-forget must have error-level logging | **Yes — primary fix** | All promoted to `.error()` with context; `.catch(() => void 0)` used for non-critical Redis ops (deliberate — ESLint exception with comment) |
| QR-010: Loops/waits must have timeouts | No | No new loops |
| QR-011: DB commit must not precede fallible side-effects | Yes | Audit write made fire-and-forget AFTER rollback response is committed |
| QR-012: No hardcoded string literals | Yes | Using existing notification category constants |
| QR-013: Use centralized config | Yes | Token TTL stored in `appConfig.unsubscribeTokenTtlMs` (single source of truth). No `process.env` with fallbacks. |
| QR-014: Never conflate distinct states | Yes | Health check `skipped` vs `unhealthy` are distinct states |
| QR-015: Bulk-load before loop | No | No bulk operations |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Impact on This Plan |
|-------------|---------|---------------------|
| `tinyops/no-parseint-without-validation` | QR-003 | Not triggered — no parseInt |
| `tinyops/no-unbounded-query` | QR-002 | All queries have `.limit(1)` |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | Not triggered — no loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | Not triggered — no new Maps |
| `no-restricted-syntax` (process.env) | QR-013 | Not triggered — using appConfig |
| `no-restricted-syntax` (empty catch) | QR-009 | **Exception needed**: `.catch(() => void 0)` on Redis DEL (non-critical cleanup). Add inline comment: `// QR-009: intentional — Redis cleanup is non-critical, failure logged elsewhere` |

## Changelog

**Include entry:** Yes
**Reason:** Security fix (template traversal, token exposure) + reliability improvement (silent failures now visible) — users benefit from shorter token TTL, scoped unsubscribe, and health check visibility
**Category:** security
**Draft title:** "Backend hardening: validation, logging, and information disclosure fixes"
**Draft summary:** "Fixed JSONB access without validation, promoted silent infrastructure failures to error-level logging, blocked template prototype traversal, and scoped unsubscribe token access to reduce information disclosure."

## Migration Notes

- **No database migration required** — all changes are code-level
- **Existing unsubscribe tokens are grandfathered** — their `expiresAt` is already set in DB; new tokens get TTL from `appConfig.unsubscribeTokenTtlMs`
- **Email templates need updating** to include `?c={category}` in unsubscribe URLs — this is a code change in the `notifyRecipient()` method, not a DB migration
- **Redis keys**: New key `health-check-skipped:{orgId}` (TTL: 1 hour, auto-expires)
- **Backward compatibility**: Unsubscribe page handles both `?c=` (scoped view) and no-param (legacy one-click unsubscribe-all) gracefully
- **New dependencies**: `DeploySafetyService` now injects `NotificationsService`; `PolicyWebhookService` now injects `NotificationsService`. Update respective module providers.
- **Rate limiting**: Resend endpoint uses Redis-based INCR rate limit (2 per 5 min per token prefix). The existing `UnsubscribeThrottleGuard` (20/min) also applies at controller level. No new packages needed.
- **App config**: New property `unsubscribeTokenTtlMs` added to `app-config.ts`
- **Email template**: Create `unsubscribe-link-refresh` template in `packages/email/src/templates/` with subject "Your new unsubscribe link" and a simple body linking to the new unsubscribe URL.
- **Controller import**: Add `Query`, `Inject` to `@nestjs/common` imports in `unsubscribe.controller.ts`. Add `AppException` from `../../common/app-exception`. Add `Redis` type from `ioredis`. Remove unused `BadRequestException`.
- **Controller DI**: Add `@Inject('REDIS') private readonly redis: Redis | null` to `UnsubscribeController` constructor. Register `'REDIS'` provider in the notifications module if not already present.
- **Resend endpoint**: Fetches user email from DB before sending (queueEmail `to` field requires email string, not userId). Also imports `users` table from schema.

## Consumer Experience Notes

These notes clarify what users experience for each fix, addressing gaps identified in consumer review:

### When JSONB config is auto-repaired:
- User receives an in-app notification (via existing notification bell) with title "Policy alert configuration corrected" or "Approval settings auto-repaired"
- Body includes WHAT was wrong, WHY (data formatting issue, not security breach), and WHAT the current value is
- `actionUrl` links to the relevant settings page
- On the settings page itself: no special "repaired" banner (the settings show current values; the notification provides the context). This avoids building settings-page-specific repair state tracking.

### When health check is skipped:
- User receives notification: "Deploy verification was skipped — Your latest deployment to [repo] went live, but we could not verify it is working correctly."
- Notification links to `/deploy-safety` where HealthCheckPill shows "Health: not checked"
- Expanded details clarify: "This does NOT mean your deploy failed. It means our automatic verification did not run."

### When template variable is blocked:
- User sees warning during editing (debounced, not disruptive)
- If saved despite warning, the rule execution renders `{{blocked.path}}` as literal text
- Rule execution log records "Template variable 'X' could not be resolved" for debugging

## References

- Original issue: GitHub #433
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md`
- Related issues: #339 (fire-and-forget QR-009), #414 (JSONB QR-004), #386 (validation gaps)
- Business review: Scores 8/7/5 — P0s are ~45min engineering for high trust ROI
- UX review: InlineStatusBanner component + health check pill + scoped unsubscribe
- Consumer review: Impact 7/10 — silent fallbacks need user-facing signals
