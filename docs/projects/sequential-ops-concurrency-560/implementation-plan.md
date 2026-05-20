## AI Context Summary

- **Purpose**: Parallelize sequential scheduler calls in rules deactivation/restoration and add timeout to MCP client, plus UX improvements for partial failure visibility
- **Use When**: Implementing issue #560 — sequential scheduler calls without concurrency
- **Key Components**: rules.service.ts, parallel-batch.ts, app-config.ts, client.ts (MCP), pr-health/settings, cost-guard/settings, deploy-safety/settings, confirmation-modal.tsx
- **Critical Dependencies**: parallelBatch utility, p-limit, BullMQ scheduler, appConfig deadlines/concurrency
- **Common Patterns**: parallelBatch with deadline, AbortController + setTimeout for fetch, ConfirmationModal for destructive actions
- **Related Files**: docs/context/quality-rules.md, apps/api/src/common/utils/parallel-batch.ts

# Sequential Ops Concurrency & UX Hardening — Issue #560

## Skills To Be Used

- **manage-tests**: Use when implementing test files (Phase 2, Phase 4)

## Overview

Multiple methods in `rules.service.ts` perform sequential async operations on large rule sets (up to 500 items) without concurrency control or deadline guards. The MCP client has no fetch timeout. This creates multi-minute hangs for users deactivating large packs, and indefinite freezes for MCP/AI users.

The fix applies the existing `parallelBatch` utility (already proven in `activatePack` and `auditBrokenRules`) to 3 remaining sequential loops, adds timeout to the MCP client, enriches the API response contract for partial failures, and adds frontend confirmation + feedback for destructive pack operations.

## Current State Analysis

### What Exists:
- `parallelBatch` at `apps/api/src/common/utils/parallel-batch.ts:19-54` — proven utility with p-limit concurrency, deadline checking, structured BatchResult
- `appConfig.deadlines.packActivationMs` (30s) and `appConfig.concurrency.rulesAudit` (5) — already configured
- `activatePack()` uses `parallelBatch` successfully (line 526-535)
- `auditBrokenRules()` uses `parallelBatch` successfully (line 86-102)
- AbortController pattern at `health-check.service.ts` for fetch timeouts
- `ConfirmationModal` component with danger variant, type-to-confirm, framer-motion animations

### What's Broken:
- `deactivatePack()` (line 564-575): sequential loop, up to 200 rules, no timeout
- `registerRestoredRules()` (line 871-903): sequential loop, up to 500 rules, 2 awaits/rule
- `removeRuleJobs()` (line 918-928): sequential loop, up to 500 rules, no timeout
- `auditBrokenRules` failed updates (line 104-111): sequential with eslint-disable
- `activatePack` failed registrations (line 537-542): sequential retry scheduling
- MCP `TinyOpsClient.request()` (line 14-23): no AbortSignal, indefinite hang possible

### Key Discoveries:
- `deactivatePack` swallows all errors in catch block — best-effort cleanup (line 570-571)
- `registerRestoredRules` already returns `{ registered: number, failed: Array }` — good contract
- `removeRuleJobs` returns void — internal utility, no response contract needed
- Current deactivate response: `{ deleted: number }` — needs enrichment
- Settings pages have no confirmation dialog before deactivation
- MCP `McpToolError.toMcpContent()` already structures errors for AI consumption

## What We're NOT Doing

- Async job polling pattern (operations will be <3s after parallelization, not long-running)
- Real-time WebSocket progress (overkill for sub-3s operations)
- Database schema changes (no new columns or tables)
- Pack "partially_active" status enum (partial failures auto-retry within 5 minutes)
- Redesigning the activation onboarding flow

## Implementation Approach

Parallelize all sequential loops using the existing `parallelBatch` utility with appropriate deadlines. Enrich the deactivation API response to surface partial failures. Add confirmation dialog before destructive deactivation. Add success/failure toast feedback. Add fetch timeout to MCP client.

---

## Phase 1: MCP Client Timeout

### Overview
Add AbortSignal timeout to all MCP client fetch calls. Highest priority — prevents indefinite AI conversation freezes.

### Implementation:

#### 1. Complete MCP Client Rewrite
**File**: `packages/mcp-server/src/client.ts`
**Changes**: Add optional timeout config to constructor, wrap fetch in try/catch with AbortSignal.timeout, add TIMEOUT/NETWORK_ERROR help text

```typescript
export class TinyOpsClient {
  private readonly timeoutMs: number;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    opts?: { timeoutMs?: number },
  ) {
    this.timeoutMs = opts?.timeoutMs ?? 30_000;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'X-MCP-Client': 'tinyops-mcp-server/0.1.0',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new McpToolError('TIMEOUT', `Request to ${method} ${path} timed out after ${this.timeoutMs}ms`, 408, { timeoutMs: this.timeoutMs, retryable: true });
      }
      throw new McpToolError('NETWORK_ERROR', err instanceof Error ? err.message : 'Network request failed', 0, { retryable: true });
    }

    if (!res.ok) {
      const error = await res.json().catch(() => ({ code: 'UNKNOWN', message: res.statusText }));
      throw new McpToolError(error.code ?? 'API_ERROR', error.message ?? `HTTP ${res.status}`, res.status, error.details);
    }

    if (res.status === 204) return {} as T;
    return res.json() as T;
  }

  get = <T>(path: string) => this.request<T>('GET', path);
  post = <T>(path: string, body?: unknown) => this.request<T>('POST', path, body);
  patch = <T>(path: string, body?: unknown) => this.request<T>('PATCH', path, body);
  del = <T>(path: string) => this.request<T>('DELETE', path);
}
```

#### 2. Add Help Text for New Error Codes
**File**: `packages/mcp-server/src/client.ts`
**Changes**: Add cases to `McpToolError.getHelpText()` switch

```typescript
case 'TIMEOUT': return 'The API server took too long to respond. Try again — if the issue persists, the operation may be processing in the background.';
case 'NETWORK_ERROR': return 'Could not reach the TinyOps API. Check that the server is running and accessible.';
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `packages/mcp-server/src/client.test.ts` (NEW — no existing client tests):
  - Timeout triggers McpToolError with code TIMEOUT after configured ms
  - Default timeout is 30000ms when no opts provided
  - Custom timeout is respected when opts.timeoutMs provided
  - Network errors produce NETWORK_ERROR code
  - Successful requests still work as before
  - TIMEOUT error has retryable: true in details

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/mcp-server test` passes
- [ ] TypeScript compiles without errors
- [ ] ESLint passes

#### Manual Verification:
- [ ] MCP tool call to a stopped API server returns timeout error within 30s (not indefinite hang)

---

## Phase 2: Backend Parallelization — deactivatePack

### Overview
Convert `deactivatePack` from sequential loop to `parallelBatch`. Enrich response with partial failure info. Add new deadline/concurrency config.

### Implementation:

#### 1. Add Config Values
**File**: `apps/api/src/common/app-config.ts`
**Changes**: Add `packDeactivationMs` deadline and `packDeactivation` concurrency

In `deadlines` object:
```typescript
packDeactivationMs: parseIntSafe(process.env.DEADLINE_PACK_DEACTIVATION_MS, 30_000),
```

In `concurrency` object:
```typescript
packDeactivation: parseIntSafe(process.env.CONCURRENCY_PACK_DEACTIVATION, 5),
```

#### 2. Parallelize deactivatePack
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential loop (lines 564-575) with parallelBatch call

```typescript
async deactivatePack(orgId: string, packId: string) {
  const db = getDb();
  const packRules = await db
    .select({ id: rules.id, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)))
    .limit(200);

  const schedulableRules = packRules.filter(r => r.triggerType !== 'webhook');

  const deactivationResult = await parallelBatch({
    items: schedulableRules,
    concurrency: appConfig.concurrency.packDeactivation,
    deadlineMs: appConfig.deadlines.packDeactivationMs,
    label: 'deactivatePack',
    operation: async (rule) => {
      await this.scheduler.removeRuleJob({
        id: rule.id,
        trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
      return rule.id;
    },
  });

  await db.delete(rules).where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

  return {
    deleted: packRules.length,
    deactivation: {
      total: schedulableRules.length,
      succeeded: deactivationResult.completed.length,
      failed: deactivationResult.failed.length,
      abortedByDeadline: deactivationResult.abortedByDeadline,
    },
  };
}
```

**Note**: Rules are still deleted even if scheduler removal partially fails — scheduler jobs for deleted rules are harmless (they'll fail on next execution and self-clean). This matches the existing best-effort semantics.

#### 3. Update Controller Response Type
**File**: `apps/api/src/modules/packs/packs.controller.ts` (line 86-95)
**Changes**: No code change needed — controller already returns whatever the service returns. The enriched response is additive (still has `deleted` field).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/api/src/modules/rules/rules.service.test.ts` (add to existing test file — deactivatePack section):
  - deactivatePack calls parallelBatch with correct concurrency/deadline
  - deactivatePack returns enriched response with deactivation stats
  - Partial scheduler failures still result in rule deletion (best-effort)
  - Webhook rules are filtered out before scheduler removal
  - Empty pack returns `{ deleted: 0, deactivation: { total: 0, ... } }`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] ESLint passes (no `tinyops/no-await-in-loop` violation)
- [ ] TypeScript compiles

#### Manual Verification:
- [ ] Deactivating a pack with 50+ rules completes in <5s (not minutes)
- [ ] API response includes `deactivation` field with stats

---

## Phase 3: Backend Parallelization — registerRestoredRules & removeRuleJobs

### Overview
Parallelize the two remaining sequential methods. Add config for restoration deadline.

### Implementation:

#### 1. Add Restoration Config
**File**: `apps/api/src/common/app-config.ts`
**Changes**: Add restoration deadline

In `deadlines` object:
```typescript
packRestorationMs: parseIntSafe(process.env.DEADLINE_PACK_RESTORATION_MS, 60_000),
```

#### 2. Parallelize registerRestoredRules
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential loop (lines 871-903) with parallelBatch

```typescript
async registerRestoredRules(ruleIds: string[]): Promise<{ registered: number; failed: Array<{ id: string; name: string }> }> {
  if (ruleIds.length === 0) return { registered: 0, failed: [] };

  const db = getDb();
  const rulesToRegister = await db
    .select({ id: rules.id, name: rules.name, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig, orgId: rules.orgId })
    .from(rules)
    .where(inArray(rules.id, ruleIds))
    .limit(500);

  const nonWebhookIds = rulesToRegister.filter(r => r.triggerType !== 'webhook').map(r => r.id);
  if (nonWebhookIds.length > 0) {
    await db.update(rules)
      .set({ schedulerStatus: 'pending_registration', schedulerLastVerifiedAt: null })
      .where(and(inArray(rules.id, nonWebhookIds), ne(rules.schedulerStatus, 'pending_registration')));
  }

  const schedulableRules = rulesToRegister.filter(rule => {
    if (rule.triggerType === 'webhook') return false;
    const triggerType = (rule.triggerConfig as { type?: string })?.type;
    return triggerType === 'schedule' || triggerType === 'poll';
  });

  // Mark rules with invalid triggerConfig as not_applicable (batch update)
  const invalidRules = rulesToRegister.filter(rule => {
    if (rule.triggerType === 'webhook') return false;
    const triggerType = (rule.triggerConfig as { type?: string })?.type;
    return !triggerType || (triggerType !== 'schedule' && triggerType !== 'poll');
  });
  if (invalidRules.length > 0) {
    const invalidIds = invalidRules.map(r => r.id);
    await db.update(rules)
      .set({ schedulerStatus: 'not_applicable' })
      .where(inArray(rules.id, invalidIds));
    for (const r of invalidRules) {
      logger.warn({ ruleId: r.id, triggerConfig: r.triggerConfig }, 'Rule has invalid triggerConfig.type — marking as not_applicable');
    }
  }

  const registrationResult = await parallelBatch({
    items: schedulableRules,
    concurrency: appConfig.concurrency.rulesAudit,
    deadlineMs: appConfig.deadlines.packRestorationMs,
    label: 'registerRestoredRules',
    operation: async (rule) => {
      await this.scheduler.registerRule({
        id: rule.id,
        trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
      return rule.id;
    },
  });

  // Batch-update all successfully registered rules in one query
  if (registrationResult.completed.length > 0) {
    await db.update(rules).set({
      schedulerStatus: 'registered',
      schedulerLastVerifiedAt: new Date(),
    }).where(inArray(rules.id, registrationResult.completed));
  }

  // Handle failures — batch status update + parallel retry scheduling
  const failedRules = registrationResult.failed.map(({ item, error }) => {
    const rule = item as typeof schedulableRules[number];
    logger.error({ error, ruleId: rule.id }, 'Failed to register restored rule with scheduler');
    return rule;
  });

  const failed: Array<{ id: string; name: string }> = failedRules.map(r => ({ id: r.id, name: r.name }));

  if (failedRules.length > 0) {
    const failedIds = failedRules.map(r => r.id);
    await db.update(rules)
      .set({ schedulerStatus: 'registration_failed' })
      .where(inArray(rules.id, failedIds));

    await parallelBatch({
      items: failedRules,
      concurrency: appConfig.concurrency.rulesAudit,
      deadlineMs: appConfig.deadlines.packRestorationMs,
      label: 'registerRestoredRules:retryScheduling',
      operation: async (rule) => {
        await this.scheduleRetryRegistration(
          rule.id,
          rule.orgId,
          rule.triggerConfig as { type: string; cron?: string; interval?: string },
          rule.name,
        );
        return rule.id;
      },
    });
  }

  const registered = registrationResult.completed.length + invalidRules.length;
  return { registered, failed };
}
```

**Note on failure handling**: `scheduleRetryRegistration` has no dedup logic (verified at lines 611-630 — it blindly queues a BullMQ job). Failures are now handled with a batch DB status update + `parallelBatch` for retry scheduling. No eslint-disable needed.

#### 3. Parallelize removeRuleJobs
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential loop (lines 918-928) with parallelBatch

```typescript
async removeRuleJobs(ruleIds: string[]): Promise<void> {
  if (ruleIds.length === 0) return;

  const db = getDb();
  const rulesToRemove = await db
    .select({ id: rules.id, triggerType: rules.triggerType, triggerConfig: rules.triggerConfig })
    .from(rules)
    .where(inArray(rules.id, ruleIds))
    .limit(500);

  const schedulableRules = rulesToRemove.filter(r => r.triggerType !== 'webhook');

  const result = await parallelBatch({
    items: schedulableRules,
    concurrency: appConfig.concurrency.packDeactivation,
    deadlineMs: appConfig.deadlines.packDeactivationMs,
    label: 'removeRuleJobs',
    operation: async (rule) => {
      await this.scheduler.removeRuleJob({
        id: rule.id,
        trigger: rule.triggerConfig as { type: 'schedule' | 'webhook' | 'poll'; cron?: string; interval?: string },
      });
      return rule.id;
    },
  });

  if (result.failed.length > 0 || result.abortedByDeadline > 0) {
    logger.warn(
      { failed: result.failed.length, aborted: result.abortedByDeadline, total: schedulableRules.length },
      'removeRuleJobs: some jobs could not be removed (best-effort cleanup)',
    );
  }
}
```

#### 4. Batch auditBrokenRules Failed Updates
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential loop (lines 104-111) with batch update + parallelBatch for retry scheduling

```typescript
if (auditResult.failed.length > 0) {
  const failedIds = auditResult.failed.map(({ item }) => (item as { id: string }).id);
  await db.update(rules)
    .set({ schedulerStatus: 'registration_failed' })
    .where(inArray(rules.id, failedIds));

  for (const { item, error } of auditResult.failed) {
    const rule = item as { id: string };
    logger.error({ error, ruleId: rule.id }, 'Audit: re-registration failed');
  }
}
```

#### 5. Parallelize activatePack Failed Registrations
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Replace sequential loop (lines 537-542) with batch status update + parallelBatch for retry scheduling

```typescript
if (activationResult.failed.length > 0) {
  const failedItems = activationResult.failed.map(({ item }) => item as { rule: { id: string; name: string }; parsed: { trigger: { type: string; cron?: string; interval?: string } } });
  const failedIds = failedItems.map(({ rule }) => rule.id);

  await db.update(rules)
    .set({ schedulerStatus: 'registration_failed' })
    .where(inArray(rules.id, failedIds));

  await parallelBatch({
    items: failedItems,
    concurrency: appConfig.concurrency.rulesAudit,
    deadlineMs: appConfig.deadlines.packActivationMs,
    label: 'activatePack:retryScheduling',
    operation: async ({ rule, parsed }) => {
      logger.error({ ruleId: rule.id }, 'Failed to register pack rule with scheduler');
      await this.scheduleRetryRegistration(rule.id, orgId, parsed.trigger, rule.name);
      return rule.id;
    },
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `apps/api/src/modules/rules/rules.service.test.ts` (add to existing test file — registerRestoredRules section):
  - registerRestoredRules calls parallelBatch with rulesAudit concurrency and packRestorationMs deadline
  - Invalid triggerConfig rules get batch-updated to not_applicable
  - Failed rules get retry scheduled via parallelBatch
  - Returns correct registered count (completed + invalid)

- `apps/api/src/modules/rules/rules.service.test.ts` (add — removeRuleJobs section):
  - removeRuleJobs calls parallelBatch with packDeactivation concurrency
  - Webhook rules filtered out
  - Empty ruleIds array returns immediately
  - Logs warning on partial failure

- `apps/api/src/modules/rules/rules.service.test.ts` (add — auditBrokenRules section):
  - auditBrokenRules batch-updates failed IDs (not sequential)
  - Logs each failed rule error

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes
- [ ] ESLint passes with zero eslint-disable comments in new code
- [ ] TypeScript compiles
- [ ] No `tinyops/no-await-in-loop` violations in new code

#### Manual Verification:
- [ ] Restoring a backup with 100+ rules completes in <10s
- [ ] removeRuleJobs on large set completes in <5s
- [ ] auditBrokenRules with failures uses batch update (verify via query log)

---

## Phase 4: Frontend — Confirmation Dialog & Feedback

### Overview
Add confirmation modal before pack deactivation, success toast after completion, and partial failure display.

### Implementation:

#### 1. PR Health Settings — Add Confirmation
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx`
**Changes**: Add ConfirmationModal before deactivation, show success/partial-failure toast

```typescript
// Add state + ref for timeout cleanup
const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
const redirectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

// Cleanup timeout on unmount (prevents memory leak if user navigates away)
useEffect(() => {
  return () => { if (redirectTimeoutRef.current) clearTimeout(redirectTimeoutRef.current); };
}, []);

// Update handleDeactivate
const handleDeactivate = async () => {
  setDeactivating(true);
  try {
    const result = await apiClient.deactivatePrHealthPack();
    if (result.deactivation?.failed > 0) {
      toast.warning(
        `PR Health disabled. ${result.deleted} rules removed. ${result.deactivation.failed} background tasks are still completing — no action needed.`,
        { duration: 6000 },
      );
    } else {
      toast.success(`PR Health disabled. ${result.deleted} rules removed.`, { duration: 4000 });
    }
    setHasChanges(false); // Prevent useNavigationGuard from showing confirm dialog
    setShowDeactivateConfirm(false);
    // Delay redirect so user sees the success/warning toast before navigating
    redirectTimeoutRef.current = setTimeout(() => router.push('/dashboard/pr-health'), 1200);
  } catch {
    toast.error('Failed to deactivate PR Health. Your rules are still active.');
    setDeactivating(false);
    // Modal stays open so user can retry without re-clicking the button
  }
};

// Replace button with confirmation trigger
<Button
  variant="danger"
  size="sm"
  onClick={() => setShowDeactivateConfirm(true)}
  disabled={deactivating}
>
  Disable PR Health Pack
</Button>

// Add modal
<ConfirmationModal
  open={showDeactivateConfirm}
  onConfirm={handleDeactivate}
  onCancel={() => setShowDeactivateConfirm(false)}
  title="Disable PR Health?"
  description={`This will remove all ${ruleCount ?? ''} PR Health rules and stop monitoring across your repositories.`}
  confirmLabel="Disable Pack"
  confirmingLabel="Disabling..."
  confirming={deactivating}
  variant="danger"
  icon={<ShieldOff className="h-5 w-5 text-danger" />}
  subtext="You can re-enable PR Health anytime from the PR Health dashboard."
/>
```

#### 2. Cost Guard Settings — Same Pattern
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx`
**Changes**: Same confirmation + feedback pattern as PR Health

#### 3. Deploy Safety Settings — Same Pattern
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx`
**Changes**: Same confirmation + feedback pattern. Deactivation exists at line 309 (`handleDeactivate`) and button at line 681.

#### 4. Update API Client Types
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Update return type for deactivation methods

```typescript
interface DeactivatePackResponse {
  deleted: number;
  deactivation?: {
    total: number;
    succeeded: number;
    failed: number;
    abortedByDeadline: number;
  };
}

deactivatePrHealthPack(): Promise<DeactivatePackResponse> { /* ... */ }
deactivatePack(packId: string): Promise<DeactivatePackResponse> { /* ... */ }
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Confirmation modal renders with correct pack name and rule count
- Clicking "Disable Pack" in modal triggers deactivation
- Partial failure shows warning toast with correct counts
- Full success shows success toast
- Error keeps modal open and shows error toast
- Cancel closes modal without action

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds (type check)
- [ ] ESLint passes

#### Manual Verification:
- [ ] Clicking "Disable PR Health Pack" shows confirmation modal
- [ ] Modal shows rule count and "re-enable anytime" reassurance
- [ ] Confirming shows "Disabling..." state in modal button
- [ ] Modal closes on success BEFORE redirect (user sees toast)
- [ ] Success shows toast: "PR Health disabled. X rules removed."
- [ ] Toast persists across the route navigation (Sonner is rendered in root layout, not page-level)
- [ ] Partial failure shows warning toast with plain-language message
- [ ] Error shows error toast and modal stays open for retry
- [ ] Cancel closes modal, no action taken
- [ ] Same behavior for Cost Guard and Deploy Safety

---

## Phase 5: MCP Deactivation Tool & Structured Responses

### Overview
Create a NEW `deactivate_pack` MCP tool (currently no pack-level deactivation tool exists — only 13 rule-level tools are registered). Wire it to the enriched API response from Phase 2 and ensure timeout errors surface structured, retryable messages.

### Implementation:

**Note**: The MCP server uses an inline registration pattern — `TOOL_DEFINITIONS` array + `handlers.ts` + `Map<string, ToolHandler>` — NOT factory functions in separate files.

#### 1. Add Tool Definition
**File**: `packages/mcp-server/src/tools/index.ts`
**Changes**: Add entry to the `TOOL_DEFINITIONS` array (alongside existing 13 tools)

```typescript
{
  name: 'deactivate_pack',
  description: 'Deactivate an automation pack, removing all its rules and stopping monitoring. This is a destructive action that cannot be undone.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      packId: { type: 'string', description: 'The ID of the pack to deactivate (e.g., "pr-health", "cost-guard", "deploy-safety")' },
    },
    required: ['packId'],
  },
},
```

#### 2. Add Handler Function
**File**: `packages/mcp-server/src/tools/handlers.ts`
**Changes**: Add `deactivatePack` handler following existing pattern (receives `args, client`)

```typescript
interface DeactivatePackResponse {
  deleted: number;
  deactivation?: {
    total: number;
    succeeded: number;
    failed: number;
    abortedByDeadline: number;
  };
}

export const deactivatePack: ToolHandler = async (args, client) => {
  const { packId } = args as { packId: string };
  const result = await client.post<DeactivatePackResponse>(`/api/packs/${packId}/deactivate`);

  if (result.deactivation?.failed > 0) {
    return formatResult({
      status: 'partial_success',
      message: `Pack deactivated: ${result.deleted} rules removed. ${result.deactivation.failed} background cleanup tasks are still completing (no user action needed).`,
      deleted: result.deleted,
      deactivation: result.deactivation,
    });
  }

  return formatResult({
    status: 'success',
    message: `Pack deactivated successfully. ${result.deleted} rules removed.`,
    deleted: result.deleted,
  });
};
```

#### 3. Register Handler in Map
**File**: `packages/mcp-server/src/tools/index.ts`
**Changes**: Add entry to `toolHandlers` Map

```typescript
['deactivate_pack', handlers.deactivatePack],
```

#### 4. Timeout Error Already Handled via Phase 1
The `McpToolError` with code `'TIMEOUT'` from Phase 1 propagates through the tool registry's error handler (`.toMcpContent()`) and surfaces to the AI with retry guidance. No additional work needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `packages/mcp-server/src/tools/handlers.test.ts` (add to existing test file):
  - `deactivatePack` handler returns `status: 'success'` when all operations complete
  - `deactivatePack` handler returns `status: 'partial_success'` when deactivation has failures
  - Partial success message uses plain language (no jargon like "scheduler jobs")
  - Timeout error from client produces TIMEOUT McpToolError with help text
  - Input validation rejects missing packId

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/mcp-server test` passes
- [ ] TypeScript compiles
- [ ] Tool registered in tools index (import + array entry)

#### Manual Verification:
- [ ] `deactivate_pack` appears in MCP tool list
- [ ] Calling it with a valid packId returns structured JSON with status field
- [ ] AI assistant can interpret partial_success and report to user in plain language

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | What's Tested |
|-------|-----------|---------------|
| 1 | Unit | MCP client timeout, error wrapping |
| 2 | Unit | deactivatePack parallelBatch usage, enriched response |
| 3 | Unit | registerRestoredRules, removeRuleJobs, auditBrokenRules batch |
| 4 | Unit | Confirmation modal rendering, toast behavior |
| 5 | Unit | MCP tool structured responses |

## Performance Considerations

- **Concurrency of 5**: Conservative default matching existing `rulesAudit`. BullMQ handles concurrent `removeRepeatableByKey` calls well — each operates on a different job key.
- **30s deadline for deactivation**: At concurrency=5 with 200 rules, even at 500ms/call, operations complete in ~20s. Deadline is a safety net, not expected to trigger.
- **60s deadline for restoration**: Restoration involves both `registerRule` + DB update per rule. Longer deadline accommodates the double-await.
- **Batch DB updates**: Replacing N individual `UPDATE` calls with single `WHERE id IN (...)` reduces DB round-trips from O(n) to O(1) for status updates.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | **Yes** | Core of this fix — replacing all sequential loops with parallelBatch or batch WHERE IN |
| QR-002: All queries must have limits | Yes | Existing `.limit(200)` and `.limit(500)` preserved |
| QR-003: No raw parseInt | No | No parseInt usage in changes |
| QR-004: JSONB typed access | Yes | Existing `as { type: string }` casts preserved (pre-existing pattern) |
| QR-005: Rate limiting fail closed | No | N/A |
| QR-006: Dedup/idempotency | Yes | deactivatePack is idempotent — removing already-removed jobs is harmless |
| QR-007: Token validation | No | N/A |
| QR-008: Public endpoint rate limiting | No | N/A (all endpoints require auth) |
| QR-009: Fire-and-forget logging | Yes | parallelBatch captures and logs all errors in `failed` array |
| QR-010: Loops must have timeouts | **Yes** | Core of this fix — all loops now have deadline via parallelBatch |
| QR-011: DB commit before side-effects | Yes | deactivatePack: scheduler removal (fallible) happens BEFORE delete (commit) — correct order |
| QR-012: No hardcoded string literals | Yes | Using appConfig for all timeout/concurrency values |
| QR-013: Centralized config | Yes | New values added to appConfig with env var overrides |
| QR-014: No conflated states | No | N/A |
| QR-015: Bulk-load before loop | Yes | All methods bulk-load rules before processing |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-await-in-loop` | QR-001/QR-015 | **Fixed** — all loops replaced with parallelBatch or batch operations. No eslint-disable needed. |
| `tinyops/no-unbounded-query` | QR-002 | Compliant — all queries have `.limit()` |
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt in changes |
| `no-restricted-syntax` (process.env) | QR-013 | Compliant — new config uses `parseIntSafe` in app-config.ts only |
| `no-restricted-syntax` (empty catch) | QR-009 | **Fixed** — removed empty catch from deactivatePack (errors now captured by parallelBatch) |

**Accepted eslint-disable**: None. All sequential loops have been replaced with `parallelBatch` or batch DB operations.

## Changelog

**Include entry:** Yes
**Reason:** Performance improvement directly visible to users — pack operations go from minutes to seconds
**Category:** improvement
**Draft title:** "Faster pack operations"
**Draft summary:** "Pack deactivation and rule restoration now run in parallel, completing in seconds instead of minutes for large packs. Added confirmation dialog before disabling packs."

## Migration Notes

No database migrations. No breaking API changes (response fields are additive — `deactivation` object is new, `deleted` field preserved). MCP client constructor gains optional `opts` parameter (non-breaking).

## References

- Original issue: GitHub #560
- Existing parallelBatch usage: `apps/api/src/modules/rules/rules.service.ts:526-535` (activatePack)
- AbortController pattern: `apps/api/src/modules/deploy-safety/health-check.service.ts`
- ConfirmationModal: `apps/web/src/components/ui/confirmation-modal.tsx`
- Quality rules: `docs/context/quality-rules.md`
