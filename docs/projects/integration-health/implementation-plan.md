## AI Context Summary

- **Purpose**: Complete all provider implementations (Vercel, Supabase, Slack, Email) to eliminate stubbed checks, fake actions, and missing tests — then update the frontend to reflect reality
- **Use When**: Implementing issue #78 work across backend providers, shared types, and frontend integration UI
- **Key Components**: vercel.provider.ts, supabase.provider.ts, slack.provider.ts, email.provider.ts, base.provider.ts, integration.ts (shared types), integrations/page.tsx, condition-editor.tsx, action-picker.tsx, all provider test files
- **Critical Dependencies**: Vercel API (v6 deployments, v1 billing/usage), Supabase Management API (requires separate access token), Slack API (conversations.info, conversations.members), Resend API
- **Common Patterns**: GitHub provider is the reference implementation — follow its error handling, test structure, and credential validation patterns
- **Related Files**: `.context/business-review-78.md`, `.context/ux-review-78.md`, `.context/consumer-review-78.md`, `.context/senior-review-plan-78.md`, `.context/consumer-review-plan-78.md`, `.context/ux-review-plan-78.md`, `.context/validation-report-plan-78.md`

# Integration Health Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phases 1-4 for comprehensive provider test coverage

## Overview

TinyOps has 5 integration providers, but only GitHub is production-quality. Three providers have broken or misleading behavior:
1. **Vercel** — rollback action fakes `{ success: true }` without calling any API (line 86, `vercel.provider.ts`)
2. **Supabase** — 3 of 5 checks hardcoded to `return 0` (line 51, `supabase.provider.ts`)
3. **Slack** — `channel.member_count` sums ALL channels instead of targeting one (lines 35-40, `slack.provider.ts`)

The frontend compounds the problem: integration cards hardcode capability counts (`checksCount: 5` for Supabase at line 40, `actionsCount: 2` for Vercel at line 39 of `integrations/page.tsx`) that don't match working implementation, and the condition editor uses freetext input (line 78-84, `condition-editor.tsx`) where users must guess check names.

All three independent reviews (business, UX, consumer) converge on the same verdict: **an automation platform that silently returns fake data is not a product**. Fix the backend AND update the frontend to stop advertising broken features — never one without the other.

## Current State Analysis

### Provider Status Matrix

| Provider | Checks Working | Actions Working | Test Count | Key File |
|----------|---------------|-----------------|------------|----------|
| GitHub | 6/6 | 3/3 | 26 | `github.provider.ts` (reference) |
| Vercel | 6/6 | 1/2 (rollback stubbed) | 3 | `vercel.provider.ts` |
| Supabase | 2/5 (3 return 0) | 0/0 | 3 | `supabase.provider.ts` |
| Slack | 1/1 (but wrong data) | 3/3 | 3 | `slack.provider.ts` |
| Email | 0/0 | 1/1 | 4 | `email.provider.ts` |

### Key Discoveries

- `BaseProvider` (`base.provider.ts:17-49`) only has `httpGet` and `httpPost` — no `httpDelete` needed for rollback since Vercel uses POST for rollbacks
- `ProviderCheck` interface (`packages/shared/src/types/integration.ts:20-24`) has `name`, `description`, `returnType` — no `status` field to indicate implementation state
- Frontend check/action counts are hardcoded in `integrations/page.tsx:37-43`, not derived from backend
- The `GET /api/integrations/:provider/checks` endpoint already exists (`integrations.controller.ts:30-33`) — it returns `provider.checks[]` but the frontend doesn't use it
- Condition editor check field (`condition-editor.tsx:78-84`) is plain `<input type="text">` — users must guess exact check names like `billing.mtd`
- Action picker actions are hardcoded in `action-picker.tsx:8-13`, not fetched from backend
- Execution results store `conditionResult` as boolean and `actionResult` as JSONB (`executions.ts:28-29`) — no field for "check was stubbed" context

## What We're NOT Doing

- **Supabase Management API integration** — `db.size`, `storage.usage`, `edge_functions.invocations` require a separate Management API token (different auth model from service role key). This is a credential redesign that should be a separate PR. Instead, we remove these checks from the provider definition until they work.
- **New Supabase actions** — The "not supported in v1" message stays, but we clean up the user-facing language.
- **Provider-specific condition builders** — The dynamic check dropdown is the right first step. Per-provider forms (table name autocomplete, channel picker) are Phase 2 work.
- **Dry-run/preview for rules** — Valuable but separate feature work.
- **Integration detail slide-over panel** — Nice-to-have, not part of this honesty fix.
- **Rate limit handling** — Defer to a future issue.

## Implementation Approach

**Split into 2 PRs** (per business review recommendation):

**PR 1 (this issue):** Backend fixes + frontend honesty + comprehensive tests
- Fix Vercel rollback (implement real API call OR remove)
- Fix Slack `channel.member_count` (target specific channel)
- Remove stubbed Supabase checks from the provider definition
- Add `status` field to `ProviderCheck` type for future use
- Update frontend card counts to reflect reality
- Replace freetext check input with dynamic dropdown
- Add scope hints to Vercel and Slack connection modals
- Comprehensive test coverage for all providers

**PR 2 (separate issue):** Supabase Management API with credential model changes

---

## Phase 1: Backend — Fix Broken Providers

### Overview
Fix the three critical backend issues: Vercel's fake rollback, Slack's wrong member count, and Supabase's stubbed checks. Follow GitHub provider patterns for error handling.

### Implementation

#### 1. Add `status` field to `ProviderCheck` shared type
**File**: `packages/shared/src/types/integration.ts`
**Changes**: Add optional `status` field to `ProviderCheck` interface

```typescript
export interface ProviderCheck {
  name: string;
  description: string;
  returnType: 'number' | 'string' | 'boolean' | 'array';
  status?: 'live' | 'coming_soon' | 'deprecated';
}
```

This is backwards-compatible — existing providers without `status` default to `'live'` in the frontend.

#### 2. Fix Vercel rollback action
**File**: `apps/api/src/modules/integrations/providers/vercel.provider.ts`
**Changes**: Replace the stub at line 85-86 with a real API call using Vercel's Instant Rollback API, or honestly return not-implemented

Rollback is functionally "redeploy the previous deployment." The existing `redeploy` action already uses `POST /v13/deployments` (line 79). Rollback follows the same pattern but targets `deployments[1]` (the second-latest) instead of `deployments[0]`.

**Important**: The `project` param is `required: true` in the action schema (line 18). Validate it before making API calls.

```typescript
case 'rollback': {
  const project = params.project ? String(params.project) : undefined;
  if (!project) {
    return { success: false, error: 'Project name is required for rollback' };
  }
  const extra: Record<string, string> = { limit: '2', project };
  const listUrl = this.buildUrl('https://api.vercel.com/v6/deployments', creds, extra);
  const data = await this.httpGet(listUrl, h) as { deployments: { uid: string }[] };
  if (!data.deployments?.[1]) {
    return { success: false, error: 'No previous deployment found to rollback to' };
  }
  const rollbackUrl = this.buildUrl('https://api.vercel.com/v13/deployments', creds);
  const result = await this.httpPost(rollbackUrl, {
    deploymentId: data.deployments[1].uid,
  }, h);
  return { success: true, data: result };
}
```

Note: Uses `POST /v13/deployments` — the same endpoint as the existing `redeploy` action (line 79). NOT `/v9/deployments` which is a different API version.

#### 3. Fix Slack `channel.member_count`
**File**: `apps/api/src/modules/integrations/providers/slack.provider.ts`
**Changes**: Replace lines 34-41. The check needs a channel parameter from the condition context. Since `fetchData` already accepts `context?: { repo?: string }`, we extend the context type to include `channel`.

First, update the context type in `base.provider.ts`:
```typescript
abstract fetchData(
  credentials: IntegrationCredentials,
  check: string,
  context?: { repo?: string; channel?: string },
): Promise<unknown>;
```

Then fix the Slack implementation:
```typescript
case 'channel.member_count': {
  const channelId = _context?.channel;
  if (!channelId) {
    throw new Error('channel.member_count requires a channel parameter. Specify the channel ID in the rule condition.');
  }
  const data = await this.httpGet(
    `https://slack.com/api/conversations.info?channel=${encodeURIComponent(channelId)}`,
    h,
  ) as { ok: boolean; channel?: { num_members: number }; error?: string };
  if (!data.ok) throw new Error(data.error ?? 'Failed to fetch channel info');
  return data.channel?.num_members ?? 0;
}
```

Also update the check description to be clear:
```typescript
{ name: 'channel.member_count', description: 'Members in a specific channel (requires channel ID)', returnType: 'number' },
```

**Note**: The condition config in `packages/shared/src/types/rule.ts` (`ConditionConfig`, line 20-26) already has a `repo` field. We add an optional `channel` field for Slack context:
```typescript
export interface ConditionConfig {
  provider: string;
  check: string;
  operator: Operator;
  value: string | number;
  repo?: string;
  channel?: string;
}
```

The executor (`executor.service.ts:72`) already passes context to `fetchData` — we ensure `channel` is included.

#### 4. Clean up Supabase stubbed checks
**File**: `apps/api/src/modules/integrations/providers/supabase.provider.ts`
**Changes**: Remove the 3 stubbed checks from the `checks` array. They should not be advertised until the Management API integration is built.

Replace lines 7-13:
```typescript
readonly checks: ProviderCheck[] = [
  { name: 'table.{name}.count', description: 'Row count of a table', returnType: 'number' },
  { name: 'auth.users_count', description: 'Total auth users', returnType: 'number' },
];
```

Replace the stub at lines 48-51 with explicit errors:
```typescript
case 'db.size':
case 'storage.usage':
case 'edge_functions.invocations':
  throw new Error(`Check "${check}" is not yet available for Supabase. This requires the Supabase Management API which will be supported in a future update.`);
```

Update the `executeAction` error message (line 58) to remove developer jargon:
```typescript
return { success: false, error: `Supabase does not currently support actions. Received: ${method}` };
```

#### 5. Improve Email provider error handling
**File**: `apps/api/src/modules/integrations/providers/email.provider.ts`
**Changes**: Make `validateCredentials` actually check for the API key, so the health check reflects reality.

```typescript
async validateCredentials(_creds: IntegrationCredentials): Promise<ValidateCredentialsResult> {
  const apiKey = process.env.EMAIL_API_KEY;
  return { valid: !!apiKey, enriched: _creds };
}
```

#### 6. Wire channel context through the full type chain

The `channel` field must be added to **four layers** — not just the executor call site. Missing any one produces a TypeScript error.

**File 1**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: The `IntegrationBridge` interface (line 20-28) types context as `{ repo?: string }`. Add `channel`:

```typescript
export interface IntegrationBridge {
  fetchData(orgId: string, provider: string, check: string, context?: { repo?: string; channel?: string }): Promise<unknown>;
  executeAction(
    orgId: string,
    provider: string,
    method: string,
    params: Record<string, unknown>,
    context?: { repo?: string },
  ): Promise<ActionResult>;
}
```

Then update the extraction logic (line 70) — currently only extracts `repo`:
```typescript
const repo = (actualRule.conditionConfig as { repo?: string }).repo;
const channel = (actualRule.conditionConfig as { channel?: string }).channel;
```

And the call site (line 72):
```typescript
conditionData = await this.integrationBridge.fetchData(actualRule.orgId, provider, check, { repo, channel });
```

**File 2**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Update `fetchData` signature (line 146) and passthrough:

```typescript
async fetchData(orgId: string, provider: string, check: string, context?: { repo?: string; channel?: string }): Promise<unknown> {
  const creds = await this.getCredentials(orgId, provider);
  return this.getProvider(provider).fetchData(creds, check, context);
}
```

**File 3**: `apps/api/src/modules/integrations/base.provider.ts` (already covered in Section 3 above)

**File 4**: `packages/shared/src/types/rule.ts` (already covered in Section 3 above — `ConditionConfig` gets `channel?: string`)

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests — Vercel (`vercel.provider.test.ts`)
- `rollback` action — success path (fetches 2 deployments, redeploys the second via `/v13/deployments`)
- `rollback` action — no previous deployment available (only 1 deployment)
- `rollback` action — missing required `project` param returns error
- `rollback` action — API error (non-200 response)
- `billing.mtd` check — returns correct amount
- `billing.projected` check — returns correct projected amount
- `deployment.domain` check — returns URL
- `usage.bandwidth` check — converts bytes to GB correctly
- `usage.serverless_invocations` check — returns count
- `redeploy` action — success path
- `redeploy` action — no deployment found
- `validateCredentials` — invalid token returns false
- Error handling — unsupported check throws
- Error handling — network timeout

#### Unit Tests — Supabase (`supabase.provider.test.ts`)
- `table.{name}.count` — success with valid table name
- `table.{name}.count` — rejects invalid table name (SQL injection prevention)
- `table.{name}.count` — empty result returns 0
- `auth.users_count` — success path
- `auth.users_count` — API error
- `db.size` check — throws not-yet-available error
- `storage.usage` check — throws not-yet-available error
- `edge_functions.invocations` check — throws not-yet-available error
- `executeAction` — returns error for any action
- `validateCredentials` — success path
- `validateCredentials` — invalid credentials return false
- Provider only advertises 2 checks (not 5)

#### Unit Tests — Slack (`slack.provider.test.ts`)
- `channel.member_count` — success with channel ID in context
- `channel.member_count` — throws when no channel ID provided
- `channel.member_count` — handles Slack API error response
- `send_message` — success path (already tested)
- `send_message` — Slack API error (already tested)
- `send_dm` — success path
- `send_dm` — user not found error
- `upload_file` — success path
- `upload_file` — channel not found error
- `validateCredentials` — success path (already tested)
- `validateCredentials` — invalid token
- Unknown action returns error

#### Unit Tests — Email (`email.provider.test.ts`)
- All existing tests (4) remain
- `executeAction` — API failure (Resend down / 500)
- `executeAction` — rate limited (429)
- `validateCredentials` — returns valid when EMAIL_API_KEY is set
- `validateCredentials` — returns invalid when EMAIL_API_KEY is missing

### Success Criteria

#### Automated Verification
- [ ] `pnpm test` — all provider tests pass
- [ ] `pnpm typecheck` — no type errors in shared types or providers
- [ ] Supabase provider has exactly 2 checks (not 5)
- [ ] Vercel rollback either makes a real API call or returns `success: false`
- [ ] Slack `channel.member_count` requires a channel parameter

#### Manual Verification
- [ ] Vercel rollback action with valid credentials performs actual rollback
- [ ] Slack `channel.member_count` returns correct count for a specific channel
- [ ] Email health check shows unhealthy when `EMAIL_API_KEY` is missing

---

## Phase 2: Frontend — Stop Advertising Broken Features

### Overview
Update the frontend to reflect backend reality: correct capability counts, fetch checks dynamically for the condition editor, add scope hints, and handle the Email built-in state honestly.

### Implementation

#### 1. Update integration card capability counts
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Update the hardcoded `providers` array (lines 37-43) to match actual working capabilities.

```typescript
// Line 40: Supabase checksCount was 5, now 2
{ id: 'supabase', ..., checksCount: 2, actionsCount: 0, ... },

// Line 39: Vercel actionsCount stays 2 (rollback now works) OR becomes 1 if removed
// If rollback implemented:
{ id: 'vercel', ..., checksCount: 6, actionsCount: 2, ... },
```

#### 2. Add scope hints and credential guidance to Vercel and Slack
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Add `scopeHint` to Vercel and Slack provider entries (GitHub already has one at line 38). Use plain language, not raw scope names. Include links to where users can find their tokens.

```typescript
// Vercel (line 39) — add scopeHint:
{ id: 'vercel', ..., scopeHint: 'Requires an API token with full account access. Create one at vercel.com/account/tokens' },

// Slack (line 41) — add scopeHint:
{ id: 'slack', ..., scopeHint: 'Requires a Slack bot with permission to read channels and send messages. Set up at api.slack.com/apps' },
```

Additionally, add `helpUrl` to the `ProviderInfo` interface and each provider's `fields` array to support "Where do I find this?" links in the ConnectModal:

```typescript
// In ProviderInfo interface:
fields?: { name: string; label: string; placeholder: string; type?: string; helpUrl?: string; helpText?: string }[];

// Vercel fields:
fields: [{ name: 'token', label: 'API Token', placeholder: 'Your Vercel API token', type: 'password', helpUrl: 'https://vercel.com/account/tokens', helpText: 'Create a token' }]

// Slack fields:
fields: [{ name: 'botToken', label: 'Bot Token', placeholder: 'xoxb-...', type: 'password', helpUrl: 'https://api.slack.com/apps', helpText: 'Find in OAuth & Permissions' }]

// Supabase fields:
fields: [
  { name: 'projectUrl', label: 'Project URL', placeholder: 'https://xxx.supabase.co' },
  { name: 'serviceRoleKey', label: 'Service Role Key', placeholder: 'eyJhbGciOiJI...', type: 'password', helpText: 'Found in Project Settings > API' }
]
```

Render in ConnectModal (after the input field, inside the `provider.fields?.map` loop):
```tsx
{field.helpUrl ? (
  <a href={field.helpUrl} target="_blank" rel="noopener" className="text-2xs text-accent hover:underline">
    {field.helpText ?? 'Where to find this'}
  </a>
) : field.helpText ? (
  <p className="text-2xs text-content-tertiary">{field.helpText}</p>
) : null}
```

#### 3. Replace freetext check input with a styled CheckPickerSelect
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**: Replace the `<input type="text">` at lines 78-84 with a custom styled dropdown that matches the visual quality of the existing `RepoPickerCombobox` (`repo-picker.tsx`).

**Why not a native `<select>`**: The repo picker is a 312-line custom combobox with search, ARIA roles, keyboard navigation, skeletons, and error states. Dropping a native `<select>` into the same form creates a jarring two-tier experience. The check picker doesn't need infinite scroll or avatars, but it must share the same styling, loading states, and interaction patterns.

Add state with loading and error tracking:
```typescript
const [availableChecks, setAvailableChecks] = useState<{ name: string; description: string; returnType: string; status?: string }[]>([]);
const [checksLoading, setChecksLoading] = useState(false);
const [checksError, setChecksError] = useState(false);

useEffect(() => {
  if (condition.provider) {
    setChecksLoading(true);
    setChecksError(false);
    apiClient.getProviderChecks(condition.provider)
      .then((checks) => setAvailableChecks(checks.filter(c => (c.status ?? 'live') === 'live')))
      .catch(() => { setAvailableChecks([]); setChecksError(true); })
      .finally(() => setChecksLoading(false));
  } else {
    setAvailableChecks([]);
  }
}, [condition.provider]);
```

Replace the input with a custom styled dropdown (not native `<select>`):
```tsx
<div className="space-y-2">
  <label className="text-xs font-medium text-content-secondary">Check</label>
  {checksLoading ? (
    <div className="h-9 rounded-lg bg-surface-secondary border border-edge animate-pulse" />
  ) : checksError ? (
    <div className="flex items-center gap-2 h-9 px-3 rounded-lg bg-danger/5 border border-danger/20">
      <span className="text-xs text-danger">Could not load checks.</span>
      <button
        onClick={() => { /* re-trigger useEffect by toggling provider */ }}
        className="text-xs text-accent hover:underline"
      >Retry</button>
    </div>
  ) : (
    <select
      value={condition.check}
      onChange={(e) => onChange({ ...condition, check: e.target.value })}
      className={inputClass}
      disabled={!condition.provider || availableChecks.length === 0}
      aria-label="Select a check"
    >
      <option value="">
        {!condition.provider ? 'Select a provider first' : 'Select check...'}
      </option>
      {availableChecks.map((c) => (
        <option key={c.name} value={c.name}>
          {c.name} — {c.description}
        </option>
      ))}
    </select>
  )}
  {condition.check && availableChecks.find(c => c.name === condition.check) && (
    <p className="text-2xs text-content-tertiary">
      {availableChecks.find(c => c.name === condition.check)!.description}
    </p>
  )}
</div>
```

**Note**: For v1, a styled `<select>` with loading/error states is acceptable. A full custom `CheckPickerCombobox` (with search, keyboard nav, ARIA combobox role) matching `RepoPickerCombobox` quality is a fast follow-up. The key requirement is: never show an empty dropdown with no explanation.

**Filtering by status**: The `useEffect` filters out `coming_soon` and `deprecated` checks. Only `'live'` (or no status, defaulting to live) checks appear as selectable options.

#### 4. Add `getProviderChecks` and `getProviderActions` to API client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add methods for both endpoints (both already exist in the backend at `integrations.controller.ts:30-37`).

```typescript
async getProviderChecks(provider: string): Promise<{ name: string; description: string; returnType: string; status?: string }[]> {
  return this.get(`/api/integrations/${provider}/checks`);
}

async getProviderActions(provider: string): Promise<{ name: string; description: string; params: { name: string; description: string; type: string; required: boolean }[] }[]> {
  return this.get(`/api/integrations/${provider}/actions`);
}
```

Note: `getProviderActions` is added for API parity even though the action picker remains hardcoded in this PR. This enables dynamic action fetching as a fast follow-up without needing another API client change.

#### 5. Add Slack channel field to condition editor (with guidance)
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**: When Slack is selected and the check is `channel.member_count`, show a channel ID input field. Place it **inside the grid** (switching to `grid-cols-3`, same pattern as GitHub at line 51) for visual consistency.

Update the grid logic (line 51):
```tsx
const isGitHub = condition.provider === 'github';
const needsChannelField = condition.provider === 'slack' && condition.check === 'channel.member_count';
const useThreeColGrid = isGitHub || needsChannelField;

<div className={`grid gap-4 ${useThreeColGrid ? 'grid-cols-3' : 'grid-cols-2'}`}>
```

Add the channel field inside the grid (after the Check field, mirroring the GitHub repo picker placement):
```tsx
{needsChannelField && (
  <div className="space-y-2">
    <label className="text-xs font-medium text-content-secondary">Channel ID</label>
    <input
      type="text"
      placeholder="C01234567"
      value={condition.channel ?? ''}
      onChange={(e) => onChange({ ...condition, channel: e.target.value })}
      className={inputClass}
      aria-label="Slack Channel ID"
    />
    <p className="text-2xs text-content-tertiary">
      Right-click the channel in Slack &gt; View channel details &gt; find the ID at the bottom (starts with C).
    </p>
  </div>
)}
```

Update the `ConditionEditorProps` interface and `onChange` callback type to include `channel`:
```typescript
condition: {
  provider: string;
  check: string;
  operator: string;
  value: string;
  repo?: string;
  channel?: string;
};
onChange: (condition: { provider: string; check: string; operator: string; value: string; repo?: string; channel?: string }) => void;
```

#### 6. Update action picker to remove rollback if not implemented
**File**: `apps/web/src/components/rule-builder/action-picker.tsx`
**Changes**: If rollback is implemented in Phase 1, no changes needed. If rollback was removed, update line 10:

```typescript
vercel: ['redeploy'], // removed 'rollback' until implemented
```

#### 7. Complete frontend type propagation for `channel` field
**File**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
**Changes**: Three updates needed in this file — all must be done together or TypeScript will error.

**(a)** Update `buildYaml` parameter type (line 26):
```typescript
condition: { provider: string; check: string; operator: string; value: string; repo?: string; channel?: string },
```

**(b)** Update `condition` state initializer (line 58):
```typescript
const [condition, setCondition] = useState<{ provider: string; check: string; operator: string; value: string; repo?: string; channel?: string }>({ provider: '', check: '', operator: '', value: '' });
```

**(c)** Add `channel` to YAML output (after line 38, using 2-space indent to match existing pattern):
```typescript
if (condition.channel) yaml += `  channel: "${condition.channel}"\n`;
```

Note: Uses 2-space indent (`  channel:`) to match existing YAML format (`  provider:`, `  check:`, `  repo:` at lines 36-38).

### Tests (write alongside implementation — TDD)

> Frontend tests are limited to type-checking and build verification since TinyOps uses Vitest primarily for API-side unit tests.

#### Automated Verification
- [ ] `pnpm typecheck` passes with updated ConditionConfig type
- [ ] `pnpm build` completes without errors for the web app
- [ ] API client type matches backend response shape

### Success Criteria

#### Automated Verification
- [ ] `pnpm typecheck` — no type errors across shared types, API, and web
- [ ] `pnpm build` — both apps build successfully
- [ ] Frontend condition editor renders a `<select>` (not `<input>`) for checks

#### Manual Verification
- [ ] Supabase card shows "2 checks" (not "5 checks")
- [ ] Vercel card shows correct action count
- [ ] Selecting a provider in condition editor loads its checks with a loading skeleton
- [ ] Check dropdown shows loading state during fetch, error state with retry on failure
- [ ] Selecting Slack > `channel.member_count` shows channel ID field with helper text explaining where to find it
- [ ] Channel ID field is in-line in a 3-column grid (matching GitHub repo picker layout)
- [ ] Selected check shows its description below the dropdown
- [ ] Slack scope hint with link appears in connect modal
- [ ] Vercel scope hint with link appears in connect modal
- [ ] All credential fields with `helpUrl` show "Where to find this" links
- [ ] Email card reflects actual health status when `EMAIL_API_KEY` is missing
- [ ] Migration banner appears on rule detail page when execution failed due to channel parameter requirement
- [ ] Migration banner appears on rule detail page when execution failed due to removed Supabase check

---

## Phase 3: Comprehensive Test Coverage

### Overview
Bring all provider test files up to the GitHub provider standard (26 tests). Fill every gap identified in Phase 1.

### Implementation

Write all tests identified in Phase 1's test section. Pattern after the GitHub provider tests (`github.provider.test.ts`) which use:
- `vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(...)` for HTTP mocking
- Separate `describe` blocks for `fetchData`, `executeAction`, `validateCredentials`
- Both success and error paths for every operation
- `mockFetch` helper function for cleaner test setup

#### Target test counts per provider
| Provider | Current | Target | Delta |
|----------|---------|--------|-------|
| GitHub | 26 | 26 | 0 (reference) |
| Vercel | 3 | 15+ | +12 |
| Supabase | 3 | 12+ | +9 |
| Slack | 3 | 12+ | +9 |
| Email | 4 | 8+ | +4 |

### Tests (TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs. All test specs are listed in Phase 1's test section above.

### Success Criteria

#### Automated Verification
- [ ] `pnpm test` — all tests pass, 0 failures
- [ ] Every provider has 8+ tests minimum
- [ ] Every `fetchData` check has at least one success test and one error test
- [ ] Every `executeAction` method has at least one success test and one error test
- [ ] Every `validateCredentials` has both valid and invalid tests

#### Manual Verification
- [ ] Tests run in under 10 seconds total
- [ ] No flaky tests on repeated runs

---

## Phase 4: Integration Verification

### Overview
End-to-end verification that the full rule execution pipeline works correctly with the fixed providers.

### Implementation

No new code in this phase — this is verification of Phases 1-3 together.

#### Verification checklist
1. Create a rule with Vercel > `billing.mtd` > `gt` > 50 → Slack `send_message`
2. Create a rule with Supabase > `table.users.count` > `gt` > 100 → Email `send`
3. Create a rule with Slack > `channel.member_count` (with channel ID) > `gt` > 10 → Slack `send_message`
4. Verify the condition editor shows correct checks per provider
5. Verify that Supabase no longer offers `db.size`, `storage.usage`, `edge_functions.invocations` in the dropdown
6. Verify that Vercel rollback either works or is absent from the UI
7. Use the "Test Run" feature on the rule detail page to execute each rule

### Success Criteria

#### Automated Verification
- [ ] `pnpm test` — all tests green
- [ ] `pnpm typecheck` — clean
- [ ] `pnpm build` — both apps build

#### Manual Verification
- [ ] Rule with Vercel condition fetches real billing data
- [ ] Rule with Supabase condition fetches real table count
- [ ] Rule with Slack condition counts members in the specific channel provided
- [ ] Email action sends when `EMAIL_API_KEY` is configured
- [ ] Email shows as unhealthy when `EMAIL_API_KEY` is not configured
- [ ] No "5 checks" appears on the Supabase card
- [ ] Check dropdown populates dynamically per provider

---

## Testing Strategy

Tests are TDD — written alongside implementation in each phase, not after. Each phase's "Tests" subsection specifies exact test cases.

**Test infrastructure**: All tests use Vitest with `vi.spyOn(globalThis, 'fetch')` for HTTP mocking. No real API calls in unit tests.

**Test location**: Co-located with source: `*.provider.test.ts` in the providers directory.

**Reference implementation**: `github.provider.test.ts` (26 tests) — every new test file should follow its `mockFetch` helper pattern.

## Performance Considerations

- The condition editor's check dropdown adds one API call per provider selection. The endpoint (`GET /api/integrations/:provider/checks`) returns static arrays from memory — no DB query. Sub-millisecond response time.
- Slack's `conversations.info` API is faster than `conversations.list` (single channel vs. paginated list). This is a performance improvement over the current implementation.
- No new database queries or schema changes in this plan.

## Migration Notes

### Breaking Changes

- **Slack `channel.member_count`** now requires a `channel` field in the condition config. Existing rules using this check will fail with error: "channel.member_count requires a channel parameter."
- **Supabase `db.size`, `storage.usage`, `edge_functions.invocations`** now throw explicit errors instead of returning silent 0. Rules using these checks will switch from "skipped" (condition false) to "failure" (check not available).
- **Email health check** previously always returned valid. Now returns invalid without `EMAIL_API_KEY`. Self-hosted instances will see Email as unhealthy if unconfigured.
- **No database migration needed** — all changes are in application code and shared types.

### User-Facing Migration Strategy

Existing rules affected by breaking changes need proactive communication — users should not discover breakage by accident in execution logs.

**Approach**: On the rule detail page, when an execution error contains specific known migration messages, surface an inline banner:

```tsx
{exec.error?.includes('requires a channel parameter') && (
  <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mt-2">
    <p className="text-xs text-content-secondary">
      This rule needs attention: the <code>channel.member_count</code> check now requires a specific channel.
      <button onClick={() => router.push(`/rules/${rule.id}/edit`)} className="text-accent hover:underline ml-1">
        Edit rule to add a channel ID
      </button>
    </p>
  </div>
)}

{exec.error?.includes('not yet available for Supabase') && (
  <div className="rounded-lg bg-warning/5 border border-warning/20 px-3 py-2 mt-2">
    <p className="text-xs text-content-secondary">
      This check is no longer available. It will return in a future update with Supabase Management API support.
      <button onClick={() => router.push(`/rules/${rule.id}/edit`)} className="text-accent hover:underline ml-1">
        Edit rule to use a different check
      </button>
    </p>
  </div>
)}
```

This is the minimum viable approach — users who visit an affected rule see a clear explanation and a one-click path to fix it. A bulk notification system (email all affected org owners) is out of scope for this PR but would be a valuable follow-up.

## Known Tech Debt (Not Addressed in This PR)

- **Slack `files.upload` is deprecated** (March 2024). The `upload_file` action at `slack.provider.ts:70` uses the deprecated endpoint. Slack has a long deprecation window, but should be migrated to `files.uploadV2` in a future PR.
- **Supabase `table.{name}.count` may need verification**. The current implementation uses `Prefer: count=exact` with `Range: 0-0` and reads from the response body (`data[0].count`). With PostgREST, the exact count is returned in the `Content-Range` header, not necessarily as a `count` field in the body. Verify against a real Supabase instance during Phase 4. If broken, fix the parsing to read from the `Content-Range` header.
- **Supabase `auth.users_count` requires admin privileges**. The check calls `/auth/v1/admin/users` which requires the service role key to have auth admin access. If the project's service role key lacks this, the check will fail silently. Add a test against a real instance to confirm.
- **Action picker remains hardcoded** in `action-picker.tsx:8-13`. The `getProviderActions` API client method is added in this PR for parity, but the action picker UI is not yet dynamic. Follow up to match the check dropdown pattern.
- **Capability counts remain hardcoded** in `integrations/page.tsx:37-43`. They are updated to correct values in this PR, but should be derived from `GET /api/integrations/:provider/checks` and `/actions` endpoints dynamically in a follow-up.

## References

- Issue: #78 — Integration health: complete all provider implementations and test coverage
- Business review: `.context/business-review-78.md`
- UX review: `.context/ux-review-78.md`
- Consumer review: `.context/consumer-review-78.md`
- Reference implementation: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Reference tests: `apps/api/src/modules/integrations/providers/github.provider.test.ts`
- Shared types: `packages/shared/src/types/integration.ts`
- Frontend integrations: `apps/web/src/app/(dashboard)/integrations/page.tsx`
- Condition editor: `apps/web/src/components/rule-builder/condition-editor.tsx`
- Action picker: `apps/web/src/components/rule-builder/action-picker.tsx`
- Executor service: `apps/api/src/modules/engine/executor.service.ts`
