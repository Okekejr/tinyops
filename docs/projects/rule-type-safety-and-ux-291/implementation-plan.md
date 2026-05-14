## AI Context Summary

- **Purpose**: Fix Rule type interface to include all 12+ missing DB fields, remove unsafe casts, and implement UX improvements for secret rotation, shadow mode confidence, scheduler status, and pack context
- **Use When**: Implementing issue #291 — rule type safety fixes and associated UI enhancements
- **Key Components**: packages/shared/src/types/rule.ts, packages/db/src/schema/rules.ts, apps/api/src/modules/rules/, apps/web/src/components/rules/, apps/web/src/app/(dashboard)/rules/[id]/page.tsx
- **Critical Dependencies**: Drizzle ORM, existing rules API, cron-parser v5, webhook-url-display component, simulation-summary component, confidence-meter component
- **Common Patterns**: Manual interface definitions (not InferSelectModel — codebase convention), service-level response types, component props interfaces
- **Related Files**: packages/db/src/schema/rules.ts, apps/api/src/modules/rules/rules.service.ts, apps/api/src/modules/rules/rules.controller.ts

# Rule Type Safety & UX Enhancements — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 1 for type assertion tests and Phase 4-5 for component behavior tests

## Overview

This plan addresses two connected concerns from issue #291:

1. **Type Safety (Phase 1-2)**: The shared `Rule` interface is missing 12+ fields that exist in the DB schema, forcing `as any` casts. We'll extend types properly and remove all unsafe casts.

2. **UX Enhancements (Phase 3-6)**: The fields being typed represent real user features with friction gaps identified in consumer/UX reviews. We'll implement secret rotation visibility, shadow confidence thresholds, scheduler status display, and pack context.

## Current State Analysis

### Type Layer
- **Shared Rule interface** (`packages/shared/src/types/rule.ts:4-17`): 14 fields — missing `webhookRateLimit`, `schedulerStatus`, `webhookSecret`, `hmacSecret`, `previousWebhookSecret`, `previousSecretExpiresAt`, `enabled`, `shadowSuccessCount`, `shadowEvaluationCount`, `lastRunAt`, `lastStatus`, `runCount`, `packId`, `triggerType`, `triggerConfig`, `conditionConfig`, `actionConfig`, `disabledByDowngrade`, `previousMode`, `createdAt`, `updatedAt`
- **Frontend RuleDetail** (`apps/web/src/app/(dashboard)/rules/[id]/page.tsx:75-93`): Partially includes some DB fields (runCount, lastRunAt, lastStatus, webhookSecret, hmacSecret) but still missing many
- **Unsafe casts**: `rules.controller.ts:203`, `rules.service.ts:334`, `rules/[id]/page.tsx:872`

### UI Components
- **webhook-url-display.tsx**: No `previousWebhookSecret`/`previousSecretExpiresAt` props — grace period only mentioned in confirmation dialog text
- **confidence-meter.tsx**: Shows "X more successful runs needed" but doesn't show the target number or allow threshold configuration
- **simulation-summary.tsx**: Passes data to ConfidenceMeter, shows stats cards
- **Scheduler status**: Not surfaced in UI at all — only used internally by the API

### Key Discoveries
- Codebase uses **manual interface definitions** (not `InferSelectModel`) — follow this convention
- API returns raw DB rows with no DTO transformation — secrets are sent to frontend
- Frontend casts with `as unknown as RuleDetail` at line 284
- `ConfidenceMeter` already has `requiredRuns` prop and `onGoLive` callback — promotion CTA exists but may not be wired up fully

## What We're NOT Doing

- No database migrations (all fields already exist in schema)
- Only one new API endpoint (`POST /rules/:id/retry-scheduler`) — leverages existing scheduler retry logic
- Not implementing `InferSelectModel` (not the codebase convention)
- Not making secrets configurable by users (they're auto-generated)
- Not adding rate limit sparkline charts (deferred to a future analytics enhancement)

## Implementation Approach

**Strategy**: Bottom-up type fix (shared types → API → frontend), then top-down UX improvements layered on the now-properly-typed fields.

**Order rationale**: Types first so UX work benefits from autocomplete and compile-time safety immediately.

---

## Phase 1: Extend Shared Rule Types

### Overview
Add all missing fields to the shared `Rule` interface. Create a `RuleResponse` type that excludes sensitive fields for frontend consumption.

### Implementation

#### 1. Extend Rule interface
**File**: `packages/shared/src/types/rule.ts`
**Changes**: Replace the current interface with one that matches the DB column names. This is an intentional rename: the old `trigger`/`condition`/`action` fields become `triggerConfig`/`conditionConfig`/`actionConfig` to match what the API actually returns. The old field names are preserved in the `ParsedRule` type for the rule builder UI (which uses the parsed YAML shape, not the DB shape).

**Breaking change check**: The `Rule` type is imported in `apps/web/src/lib/api-client.ts:207` as the return type for `getRules()` and `getRule()`. After this rename, any code that accessed `rule.trigger` (old name) will get a compile error — this is INTENTIONAL because the API never actually returned a `trigger` field (it returns `triggerConfig`). The frontend was always accessing `triggerConfig` via casts anyway.

**CRITICAL: `Rule` vs `RuleInput` are separate types.** The backend code that accesses `parsed.trigger`, `parsed.condition`, `parsed.action` (in `rule-validator.service.ts`, `rules.service.ts`, `scheduler.service.ts`, `pr-health.service.ts`) uses `RuleInput` from `packages/shared/src/validation/rule-schema.ts` — a SEPARATE type that validates YAML input. `RuleInput` keeps the field names `trigger`/`condition`/`action` because those are the user-facing YAML keys. Do NOT rename `RuleInput` or `ruleSchema` fields — only the `Rule` interface (which represents the DB/API shape). The `ParsedRule` interface in this plan exists for documentation clarity but `RuleInput` is the actual parsed-YAML type used by the backend.

```typescript
export type RuleMode = 'disabled' | 'shadow' | 'live';
export type SchedulerStatus = 'registered' | 'pending_registration' | 'registration_failed';
export type RuleStatus = 'success' | 'failure' | 'skipped' | 'timeout';

export interface Rule {
  id: string;
  orgId: string;
  name: string;
  description: string | null;
  yamlSource: string;
  parsedRule: Record<string, unknown>;
  enabled: boolean | null;
  mode: RuleMode;
  triggerType: string;
  triggerConfig: TriggerConfig;
  conditionConfig: ConditionConfig | null;
  actionConfig: ActionConfig;
  scheduleGuard: ScheduleGuard | null;
  webhookSecret: string | null;
  hmacSecret: string | null;
  previousWebhookSecret: string | null;
  previousSecretExpiresAt: string | null;
  packId: string | null;
  lastRunAt: string | null;
  lastStatus: RuleStatus | null;
  schedulerStatus: SchedulerStatus;
  lastScheduledAt: string | null;
  runCount: number | null;
  shadowSuccessCount: number | null;
  shadowEvaluationCount: number | null;
  webhookRateLimit: number | null;
  disabledByDowngrade: boolean;
  previousMode: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

// Frontend-safe type — excludes the previous secret value (expiry date is safe to show)
export type RuleResponse = Omit<Rule, 'previousWebhookSecret'>;

// Legacy compat: the "parsed" shape used in rule builder UI
export interface ParsedRule {
  trigger: TriggerConfig;
  condition?: ConditionConfig;
  action: ActionConfig;
  scheduleGuard?: ScheduleGuard;
}
```

#### 2. Update shared package exports
**File**: `packages/shared/src/types/index.ts` (or wherever rule types are re-exported)
**Changes**: Export new types `RuleResponse`, `RuleStatus`, `ParsedRule`

#### 3. Add runtime secret stripping in the API controller
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: Add a `toRuleResponse` helper that strips `previousWebhookSecret` from the raw DB row before returning to the client. This ensures the secret never travels over the wire, not just at the type level:

```typescript
function toRuleResponse(rule: DbRule): RuleResponse {
  const { previousWebhookSecret, ...response } = rule;
  return response;
}
```

Apply this in the `findOne` endpoint (the `GET /rules/:id` handler):
```typescript
@Get(':id')
async findOne(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  const rule = await this.rulesService.findByIdAndOrg(id, req.user.orgId);
  if (!rule) throw new AppException({ ... });
  return toRuleResponse(rule);
}
```

Also apply to the `findAll` endpoint that returns the rules list, stripping secrets from each rule in the array.

### Tests (TDD)

#### Unit Tests
- Type assertion test: verify `Rule` type satisfies all DB column names (compile-time check)
- Verify `RuleResponse` correctly omits `previousWebhookSecret`
- Verify `toRuleResponse` strips `previousWebhookSecret` at runtime (not just type-level)

#### Integration Tests
- API test: `GET /rules/:id` response body does NOT contain `previousWebhookSecret` key

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/shared build` compiles without errors
- [ ] All packages that import from `@tinyops/shared` still compile
- [ ] Integration test verifies `previousWebhookSecret` is absent from API response

#### Manual Verification
- [ ] Confirm no runtime behavior change
- [ ] Verify in browser devtools that `previousWebhookSecret` is NOT in the network response

---

## Phase 2: Remove Unsafe Casts

### Overview
Update API service/controller and frontend to use the new proper types, eliminating all `as any` casts.

### Implementation

#### 1. Fix rules.service.ts
**File**: `apps/api/src/modules/rules/rules.service.ts:334`
**Changes**: Remove `as any` from `.set({ webhookRateLimit } as any)` → `.set({ webhookRateLimit })`.

**Verified**: This compiles cleanly. There are 100+ `.set()` calls on the same `rules` table without `as any` (e.g., `rotateWebhookSecret` at line 348 sets multiple fields without casts). This was the ONLY `.set()` in the entire codebase that used `as any` — it was unnecessary and likely a leftover from before the column was added to the schema.

#### 2. Fix rules.controller.ts
**File**: `apps/api/src/modules/rules/rules.controller.ts:203`
**Changes**: Remove `(rule as any).webhookRateLimit` — access directly since the DB row type now includes this field.

```typescript
// Before:
const limit = (rule as any).webhookRateLimit ?? 60;

// After:
const limit = rule.webhookRateLimit ?? 60;
```

#### 3. Fix frontend RuleDetail interface
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Delete the local `RuleDetail` interface (lines 75-93) and import `RuleResponse` from `@tinyops/shared`. Then fix ALL casts in this file:

```typescript
import type { RuleResponse } from '@tinyops/shared';

// Fix ALL `as unknown as RuleDetail` casts (lines 284, 443, 485, 587, 601):
// These are return values from apiClient.getRule/updateRule calls.
// Before:
const r = ruleData as unknown as RuleDetail;
// After:
const r = ruleData as RuleResponse;
// (or better: update apiClient.getRule return type to RuleResponse, eliminating the cast entirely)

// Fix the `as any` cast at line 872:
// Before:
currentLimit={(rule as any).webhookRateLimit ?? null}
// After:
currentLimit={rule.webhookRateLimit ?? null}
```

Note: There are also ~6 `as unknown` casts for `Execution` type objects (lines 301, 304, 305, 1017, 1020, 1021) — these are a SEPARATE type (`ExecutionRow`) and are NOT part of this issue. Leave those alone.

#### 4. Fix rules list page casts
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx:326-336`
**Changes**: The list page has 11 `as unknown` casts to access `triggerType`, `triggerConfig`, `mode`, `lastStatus`, `lastRunAt`, `runCount`, `packId`, `conditionConfig`, `actionConfig`, `scheduleGuard`, and `createdBy`. Since these fields are now on `RuleResponse`, import the type and remove the casts:

```typescript
// Replace:
const rules = data.data as unknown as RuleResponse[];
// Then access fields directly without casting
```

#### 5. Fix controller conditionConfig cast
**File**: `apps/api/src/modules/rules/rules.controller.ts:317`
**Changes**: Remove `conditionConfig as unknown as ConditionConfig` — once the Rule type includes `conditionConfig: ConditionConfig | null`, this cast is redundant since the DB row type already includes it properly.

#### 6. Grep and fix any remaining unsafe casts in rules files
Search pattern: `as any` and `as unknown` in `apps/api/src/modules/rules/` and `apps/web/src/app/(dashboard)/rules/`

**Expected remaining casts that are OUT OF SCOPE** (not Rule type related):
- Execution-related casts in `rules/[id]/page.tsx` (lines 301, 304-305, 1017, 1020-1021) — these are `ExecutionRow` type issues, separate concern
- `webhook-payload-explorer.tsx:89` — benign display cast for JSON rendering

### Tests (TDD)

#### Unit Tests
- Verify `rules.service.ts` compiles with no `as any`
- Verify `rules.controller.ts` compiles with no `as any`

#### Integration Tests
- API test: `GET /rules/:id/rate-limit/status` returns proper `limit` value
- Frontend: rule detail page renders without runtime errors

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api build` passes with zero `as any` in rules module
- [ ] `pnpm --filter @tinyops/web build` passes with zero `as any` in rules pages
- [ ] `grep -r "as any" apps/api/src/modules/rules/ apps/web/src/app/\(dashboard\)/rules/` returns no results
- [ ] Type checking passes across the monorepo

#### Manual Verification
- [ ] Rules detail page loads correctly
- [ ] Rate limit status endpoint returns expected values

---

## Phase 3: Secret Rotation Grace Period UX

### Overview
After a user rotates their webhook secret, show them that the previous secret is still valid during the 24-hour grace period. Display both secrets and a countdown timer.

### Implementation

#### 1. Extend WebhookUrlDisplay props
**File**: `apps/web/src/components/rules/webhook-url-display.tsx`
**Changes**: Add `previousSecretExpiresAt` prop and grace period UI

```typescript
interface WebhookUrlDisplayProps {
  ruleId: string;
  webhookSecret: string;
  hmacSecret?: string | null;
  previousSecretExpiresAt?: string | null;  // NEW
  onSecretRotated?: (newSecret: string) => void;
}
```

#### 2. Add grace period banner with success context
**File**: `apps/web/src/components/rules/webhook-url-display.tsx`
**Changes**: After rotation, show a brief success toast (via existing toast system), then render a persistent informational banner below the current secret showing the grace period. The banner provides actionable guidance:

```tsx
{previousSecretExpiresAt && new Date(previousSecretExpiresAt) > new Date() && (
  <div className="mt-3 rounded-lg bg-info/10 border border-info/20 p-3">
    <div className="flex items-center gap-2 text-sm font-medium text-info">
      <Shield className="h-4 w-4" />
      Grace period active
    </div>
    <p className="mt-1 text-xs text-content-secondary">
      Your previous secret is still accepted until{' '}
      <span className="font-medium">{formatFuture(new Date(previousSecretExpiresAt))}</span>.
      Update the secret in your webhook consumer, then test with the &quot;Send Test&quot; button above to verify.
    </p>
  </div>
)}
```

Additionally, add `toast` import and update `handleRotate`:
```typescript
import { toast } from 'sonner'; // add to imports at top of file

const handleRotate = async () => {
  setRotating(true);
  try {
    const result = await apiClient.rotateWebhookSecret(ruleId);
    setCurrentSecret(result.newSecret);
    setPreviousSecretExpiresAt(result.oldSecretExpiresAt); // update local state
    onSecretRotated?.(result.newSecret);
    setShowRotateConfirm(false);
    toast.success('Secret rotated. Your previous secret will work for 24 hours.');
  } catch { /* keep current */ }
  setRotating(false);
};
```

Note: The banner uses `bg-info` (blue) rather than `bg-warning` (yellow) because this is informational, not a problem. The previous secret is working — the user just needs to update when convenient. Yellow would create unnecessary urgency/alarm.

#### 3. Pass prop from rules detail page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Pass `previousSecretExpiresAt` to `WebhookUrlDisplay`:

```tsx
<WebhookUrlDisplay
  ruleId={rule.id}
  webhookSecret={rule.webhookSecret!}
  hmacSecret={rule.hmacSecret}
  previousSecretExpiresAt={rule.previousSecretExpiresAt}
  onSecretRotated={handleSecretRotated}
/>
```

#### 4. Update rotation handler to refresh expiry
After rotation succeeds, the API response should include `oldSecretExpiresAt`. Update local state so the banner appears immediately.

### Tests (TDD)

#### Unit Tests
- `WebhookUrlDisplay` renders grace period banner when `previousSecretExpiresAt` is future date
- `WebhookUrlDisplay` does NOT render banner when `previousSecretExpiresAt` is null
- `WebhookUrlDisplay` does NOT render banner when `previousSecretExpiresAt` is in the past
- After rotation: success toast is shown AND grace period banner appears immediately
- Banner text includes actionable guidance ("Update the secret in your webhook consumer")

### Success Criteria

#### Automated Verification
- [ ] Component renders without errors in all states
- [ ] TypeScript compiles with new props
- [ ] Banner conditional logic tests pass

#### Manual Verification
- [ ] After rotating a secret, success toast appears briefly
- [ ] Grace period banner shows below the new secret with blue (info) styling
- [ ] Banner includes the expiry time and actionable next step
- [ ] Banner disappears after expiry time passes (or on page reload after expiry)

---

## Phase 4: Shadow Mode Confidence Threshold Visibility

### Overview
Make the confidence threshold explicit and actionable. Show "X of Y runs needed" instead of just "X more needed". Display the threshold prominently so users know what target to aim for.

### Implementation

#### 1. Update ConfidenceMeter display text
**File**: `apps/web/src/components/rules/confidence-meter.tsx`
**Changes**: Show progress as fraction (e.g., "7 / 10 successful runs") instead of remainder:

```typescript
// Before (line 49):
statusText = `${requiredRuns - successCount} more successful runs needed`;

// After:
statusText = `${successCount} / ${requiredRuns} successful runs`;
```

#### 2. Verify fraction display already exists — adjust statusText only
**File**: `apps/web/src/components/rules/confidence-meter.tsx`
**Note**: The center-of-meter fraction (`{successCount}/{requiredRuns}`) already exists at line 97-99 as an absolutely-positioned `<span>` overlaid on the SVG. **Do NOT add a duplicate.** The only change here is to the `statusText` logic (step 1 above) so the text BELOW the meter provides context while the existing fraction inside the meter shows raw progress. No visual element needs to be added — just confirm the existing `<span>` renders the fraction correctly and leave it as-is.

#### 3. Enhance "Ready to go live" state with prominent promotion CTA
**File**: `apps/web/src/components/rules/confidence-meter.tsx`
**Changes**: The `onGoLive` callback already exists. Make the button visually distinct (green/success accent, icon) and add a confirmation dialog to prevent accidental promotion:

```tsx
{readyToGoLive && (
  <>
    <Button
      size="sm"
      onClick={() => setShowGoLiveConfirm(true)}
      className="mt-2 bg-success text-white hover:bg-success/90"
    >
      <Zap className="h-3.5 w-3.5 mr-1.5" />
      Go Live
    </Button>

    <ConfirmationModal
      open={showGoLiveConfirm}
      title="Promote to live?"
      description="This rule will start executing real actions. You can switch back to shadow mode at any time."
      confirmLabel="Go Live"
      variant="success"
      onConfirm={() => { onGoLive(); setShowGoLiveConfirm(false); }}
      onCancel={() => setShowGoLiveConfirm(false)}
    />
  </>
)}
```

This uses the existing `ConfirmationModal` component (`apps/web/src/components/ui/confirmation-modal.tsx`). The component currently only supports `'danger' | 'warning'` variants — **add a `'success'` variant** to both the modal's variant config AND the Button component's `cva` variants:

```typescript
// In apps/web/src/components/ui/button.tsx — extend the cva variants:
success: 'bg-success text-white hover:bg-success/90',  // NEW

// In confirmation-modal.tsx, extend the variant type and config:
type ConfirmVariant = 'danger' | 'warning' | 'success';

// The confirm Button uses: <Button variant={variant} ...>
// Since we added 'success' to Button's cva, it now resolves correctly.
```

Both additions are small (one line each) and ensure the `success` variant propagates through the component hierarchy correctly.

**Note on ConfirmationModal props**: The actual component accepts: `open`, `onConfirm`, `onCancel`, `title`, `description` (ReactNode), `warning?`, `confirmLabel?` (default "Delete"), `confirmingLabel?`, `confirming?`, `variant?`, `icon?`, `confirmIcon?`, `subtext?` (default "We can't recover this once it's gone."), `typeToConfirm?`. For Go Live, set `subtext={null}` to hide the destructive-action subtext, and set `confirmLabel="Go Live"`.

The "Go Live" label follows Linear/Vercel's 2-word CTA convention. The green styling makes it visually distinct from destructive actions.

#### 4. Add threshold context to SimulationSummary
**File**: `apps/web/src/components/rules/simulation-summary.tsx`
**Changes**: Below the stats cards, add a single line showing the threshold:

```tsx
<p className="text-xs text-content-tertiary mt-2">
  Promotion threshold: {requiredRuns} successful runs at 90%+ success rate
</p>
```

### Tests (TDD)

#### Unit Tests
- ConfidenceMeter displays fraction "{successCount}/{requiredRuns}" inside the circular meter
- ConfidenceMeter shows "Go Live" button only when readyToGoLive=true
- Clicking "Go Live" opens confirmation dialog (does not immediately call onGoLive)
- Confirming the dialog calls onGoLive
- Canceling the dialog does NOT call onGoLive
- SimulationSummary renders threshold text with requiredRuns value

### Success Criteria

#### Automated Verification
- [ ] Components render correctly in all states
- [ ] TypeScript compiles
- [ ] Confirmation dialog tests pass

#### Manual Verification
- [ ] Shadow mode rule shows "X/Y" inside the circular progress meter
- [ ] "Go Live" button is green with icon, visually distinct from other buttons
- [ ] Clicking "Go Live" shows confirmation dialog before executing
- [ ] Users can immediately understand what target they need to hit
- [ ] Threshold context line is visible below simulation stats

---

## Phase 5: Scheduler Status Display

### Overview
For schedule-triggered rules, show the scheduler registration status and next scheduled run time. If the scheduler is in an error state, show a warning.

### Implementation

#### 1. Add scheduler status to rules detail page header
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Near the rule header (mode control area), add a scheduler status indicator for schedule-triggered rules:

```tsx
{rule.triggerType === 'schedule' && rule.schedulerStatus === 'registration_failed' && (
  <div className="flex items-center justify-between rounded-lg bg-danger/10 border border-danger/20 px-3 py-2 text-sm text-danger">
    <div className="flex items-center gap-2">
      <AlertTriangle className="h-4 w-4" />
      <span>Schedule paused — unable to register this rule&apos;s schedule</span>
    </div>
    <Button
      size="xs"
      variant="ghost"
      onClick={handleRetryScheduler}
      className="text-danger hover:bg-danger/10"
    >
      <RefreshCw className="h-3.5 w-3.5 mr-1" />
      Retry
    </Button>
  </div>
)}

{rule.triggerType === 'schedule' && rule.schedulerStatus === 'pending_registration' && (
  <div className="flex items-center gap-2 rounded-lg bg-warning/10 border border-warning/20 px-3 py-2 text-sm text-warning">
    <Clock className="h-4 w-4 animate-pulse" />
    Registering schedule...
  </div>
)}
```

#### 2. Add scheduler retry handler
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Add handler that calls the existing scheduler retry endpoint and refreshes rule state:

```typescript
const [retryingScheduler, setRetryingScheduler] = useState(false);

const handleRetryScheduler = async () => {
  setRetryingScheduler(true);
  try {
    await apiClient.retryScheduler(rule.id);
    loadRule(); // refresh to show updated schedulerStatus
  } catch {
    toast.error('Retry failed. Try again or check your rule configuration.');
  }
  setRetryingScheduler(false);
};
```

If no `retryScheduler` endpoint exists yet in the API client, add one:
```typescript
// In apps/web/src/lib/api-client.ts
retryScheduler: (ruleId: string) =>
  request<void>(`/api/rules/${ruleId}/retry-scheduler`, { method: 'POST' }),
```

And the corresponding controller method. **Note**: This endpoint may already exist at `rules.controller.ts:255` WITHOUT a `@Roles` decorator — if so, ADD the `@Roles('owner', 'admin')` decorator (this is also a security fix, restricting an existing unprotected endpoint to admin/owner only):

```typescript
// In rules.controller.ts — add or update:
@Post(':id/retry-scheduler')
@Roles('owner', 'admin')  // Security fix: was previously unprotected
async retryScheduler(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
  return this.rulesService.retrySchedulerRegistration(id, req.user.orgId);
}
```

#### 3. Show next scheduled run in Overview tab
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: In the trigger stat card (Overview tab), add "Next run" info for schedule rules:

```tsx
// In the Trigger stat card, add:
{rule.triggerType === 'schedule' && rule.lastScheduledAt && (
  <p className="text-xs text-content-tertiary mt-1">
    Last scheduled: {formatRelative(rule.lastScheduledAt)}
  </p>
)}
```

#### 4. Compute and display next run time
`cron-parser` v5 is already installed and `nextRunTime` already exists at `apps/web/src/lib/rule-sentence.ts:127`. Reuse it:

```typescript
import { nextRunTime } from '@/lib/rule-sentence';
```

For display, note that `formatRelative` (from `@/lib/format-time`) only handles past dates (produces "5m ago"). For future dates, create a `formatRelativeFuture` helper or use `Intl.RelativeTimeFormat`:

```typescript
// In apps/web/src/lib/format-time.ts — add:
export function formatFuture(date: Date | null): string {
  if (!date) return 'Unknown';
  const diffMs = date.getTime() - Date.now();
  if (diffMs < 0) return 'Now';
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 60) return `in ${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `in ${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  return `in ${diffDays}d`;
}
```

Display in the trigger stat card:
```tsx
{rule.triggerType === 'schedule' && rule.triggerConfig?.cron && (
  <p className="text-xs text-content-tertiary mt-1">
    Next run: {formatFuture(nextRunTime(rule.triggerConfig.cron as string))}
  </p>
)}
```

### Tests (TDD)

#### Unit Tests
- Scheduler error banner renders when `schedulerStatus === 'registration_failed'` and `triggerType === 'schedule'`
- Scheduler error banner does NOT render for webhook rules
- Pending banner renders for `pending_registration` status
- "Retry" button calls the retry endpoint and triggers rule refresh
- `formatFuture` returns "in 5m" for a date 5 minutes from now
- `formatFuture` returns "in 2h" for a date 2 hours from now
- `formatFuture` returns "in 3d" for a date 3 days from now
- `formatFuture` returns "Now" for past dates

#### Integration Tests
- API test: `POST /rules/:id/retry-scheduler` updates schedulerStatus to 'pending_registration'

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] No rendering errors for any scheduler status value
- [ ] Retry endpoint tests pass

#### Manual Verification
- [ ] Schedule rule with failed registration shows red banner with "Retry" button
- [ ] Clicking "Retry" shows loading state, then banner disappears on success
- [ ] Schedule rule with successful registration shows no extra banners
- [ ] "Next run" time displays correctly for cron rules
- [ ] "Last scheduled" time displays correctly in Overview tab

---

## Phase 6: Pack Membership Context

### Overview
When a rule belongs to a pack (e.g., PR Health), show contextual information on the detail page explaining the relationship.

### Implementation

#### 1. Add pack context banner
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: Below the header, if `rule.packId` is set, show a subtle info banner:

```tsx
{rule.packId && (
  <div className="flex items-center gap-2 rounded-lg bg-accent/5 border border-accent/10 px-3 py-2 text-sm text-content-secondary">
    <Package className="h-4 w-4 text-accent" />
    <span>
      Part of <span className="font-medium text-content-primary">{formatPackName(rule.packId)}</span> pack.
      Your edits are preserved — pack updates won&apos;t overwrite custom changes.
    </span>
  </div>
)}
```

#### 2. Create pack name formatter utility
**File**: `apps/web/src/lib/format-pack.ts` (new file)
**Changes**: Simple utility to convert pack IDs to display names:

```typescript
const PACK_NAMES: Record<string, string> = {
  'pr-health': 'PR Health',
  'deploy-safety': 'Deploy Safety',
  'cost-guard': 'Cost Guard',
};

export function formatPackName(packId: string): string {
  return PACK_NAMES[packId] ?? packId.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}
```

#### 3. Add edit-mode pack context
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`
**Changes**: In the edit mode section, if `packId` is set, show context about what happens on save.

**Pre-implementation verification**: Before writing the copy, check `apps/api/src/modules/packs/` to confirm whether pack activation overwrites user edits or preserves them. The exact wording depends on the actual behavior:

- If packs DON'T overwrite edits: "Your changes are saved independently of the pack template."
- If packs DO overwrite on re-activation: "Re-activating this pack will reset your changes. Save your YAML locally before re-activation."

```tsx
{rule.packId && editMode && (
  <p className="text-xs text-content-tertiary mb-2 flex items-center gap-1.5">
    <Info className="h-3.5 w-3.5" />
    {/* Copy determined by pack behavior verification above */}
    Editing a pack rule. Your changes are saved independently.
  </p>
)}
```

### Tests (TDD)

#### Unit Tests
- `formatPackName('pr-health')` returns "PR Health"
- `formatPackName('unknown-pack')` returns "Unknown Pack" (title-cased)
- Pack banner renders when `packId` is truthy
- Pack banner does NOT render when `packId` is null

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] `formatPackName` utility tests pass

#### Manual Verification
- [ ] PR Health pack rule shows "Part of PR Health pack" banner
- [ ] Rules without a pack show no banner
- [ ] Edit mode shows the "independent of pack template" note

---

## Testing Strategy

Tests are written alongside each phase (TDD approach):

| Phase | Test Type | Coverage |
|-------|-----------|----------|
| 1 | Type assertion (compile-time) | Rule interface completeness |
| 2 | Build verification | Zero `as any` casts remaining |
| 3 | Component unit test | Grace period banner states |
| 4 | Component unit test | Confidence meter text/button |
| 5 | Component unit test | Scheduler banner states |
| 6 | Unit + component test | Pack formatter + banner |

## Loading & State Considerations

- All new UI elements (banners, badges, meter text) render from data already loaded with the main rule fetch — no additional loading states needed since they appear/disappear with the rule data
- Grace period banner uses client-side date comparison (no polling, no flash)
- Scheduler retry button shows inline loading spinner while the POST is in-flight, then triggers a rule re-fetch
- "Go Live" confirmation dialog prevents double-clicks with a disabled state on the confirm button while processing

## Performance Considerations

- No new API calls for display — all data is already returned in the existing `getRule` response
- One new POST endpoint (`retry-scheduler`) — only called on explicit user action
- No additional database queries — fields already exist on the row
- `cron-parser` v5 is already bundled (used by `rule-sentence.ts`) — no bundle size increase

## Migration Notes

- No database migrations required (all columns exist)
- No breaking API changes (extending response, not modifying)
- Frontend changes are additive (new UI elements, not restructuring)
- The `RuleDetail` interface removal is safe — it's local to one file

## References

- Issue: https://github.com/Okekejr/tinyops/issues/291
- DB schema: `packages/db/src/schema/rules.ts`
- Shared types: `packages/shared/src/types/rule.ts`
- Rules controller: `apps/api/src/modules/rules/rules.controller.ts:203`
- Rules service: `apps/api/src/modules/rules/rules.service.ts:334`
- Frontend detail page: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:75-93, 284, 872`
- Webhook URL component: `apps/web/src/components/rules/webhook-url-display.tsx`
- Confidence meter: `apps/web/src/components/rules/confidence-meter.tsx`
- Simulation summary: `apps/web/src/components/rules/simulation-summary.tsx`
