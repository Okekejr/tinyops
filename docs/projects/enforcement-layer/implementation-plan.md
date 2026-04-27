## AI Context Summary

- **Purpose**: Add policy enforcement layer — GitHub commit status checks, advisory/blocking policies, violation UX, and emergency overrides
- **Use When**: Implementing any part of the enforcement layer feature (issue #25)
- **Key Components**: policies DB table, policy.service, enforcement.service, GitHubProvider.set_commit_status, policy CRUD API, policy pages (dashboard/create/detail/violation), sidebar nav update
- **Critical Dependencies**: GitHub integration (token with `statuses:write`), existing rule engine (condition evaluation, shadow mode), webhook pipeline (BullMQ), Drizzle ORM
- **Common Patterns**: NestJS controller/service, BaseProvider actions, Drizzle schema, step-based form builder, CSS variable design tokens, Framer Motion animations
- **Related Files**: `apps/api/src/modules/engine/executor.service.ts`, `apps/api/src/modules/integrations/providers/github.provider.ts`, `apps/api/src/modules/webhooks/webhook.service.ts`, `packages/db/src/schema/rules.ts`, `apps/web/src/components/dashboard/sidebar.tsx`, `apps/web/src/app/(dashboard)/rules/new/page.tsx`

# Enforcement Layer Implementation Plan

**Issue**: #25 — Enforcement layer: block merges, enforce policies, gate deploys
**Branch**: `feature/enforcement-layer`

## Skills To Be Used

- **manage-tests**: Use when implementing test files for policy service, enforcement service, and API endpoints (Phases 1–4)

## Overview

TinyOps currently notifies about problems but can't prevent them. This plan adds a **policy enforcement layer** that sets GitHub commit status checks on PRs, enabling teams to block merges until conditions pass. The approach is phased: start with the commit status action and policy data model, build the full trust-building UX (advisory → warn → block progression), then layer in override/bypass and compliance views.

All three reviews (business, consumer, UX) converge on the same priorities:
1. Ship `set_commit_status` as a new GitHub action fast — it's 80% of the value
2. Advisory mode must be the default — trust before enforcement
3. Developer violation experience is the highest-priority UX work
4. Emergency overrides are a prerequisite for blocking

## Current State Analysis

### Key Discoveries

- **Rule engine** already has trigger → condition → action flow with shadow mode (`executor.service.ts:52-187`). Policies can reuse this evaluation pipeline.
- **GitHub provider** (`github.provider.ts:19-27`) has 3 actions (`pr_comment`, `create_issue`, `add_label`). Adding `set_commit_status` is a natural extension using `POST /repos/{owner}/{repo}/statuses/{sha}`.
- **Shadow mode** (`executor.service.ts:114-136`) records `wouldExecute` without acting. This maps directly to "advisory mode" for policies.
- **Webhook pipeline** (`webhook.service.ts:238-247`) enqueues to BullMQ then returns 200. For enforcement, we need a **synchronous fast-path** that evaluates and posts the status without waiting for the queue.
- **Plan limits** already include `maxProtectedRepos` (`limits.ts:1-6`). Adding `maxPolicies` per plan is straightforward.
- **Condition service** (`condition.service.ts`) supports 12 operators with nested path lookup for **single** conditions. Policies need multi-condition evaluation with AND/OR logic — requires a new `evaluateGroup()` method (see Phase 1.7).
- **Sidebar** (`sidebar.tsx:36-66`) is a simple `NavSection[]` array. Adding "Enforcement" section requires ~10 lines.
- **Rule builder** (`rules/new/page.tsx`) is a 3-step wizard. Policy creator extends this to 4 steps.

### Architecture Constraints

- **Reliability gap**: Current webhook processing is async (BullMQ). GitHub expects status checks to appear within seconds. Enforcement needs a synchronous evaluation path that bypasses the queue for policy checks triggered by PR webhooks.
- **GitHub API**: `POST /repos/{owner}/{repo}/statuses/{sha}` requires the commit SHA and sets one of: `pending`, `success`, `failure`, `error`. The `context` field (e.g., `TinyOps/require-tests`) identifies the check. The `target_url` field links to the violation detail page.
- **Token scope**: Setting commit statuses requires `repo` scope for classic PATs (already validated at `github.provider.ts:89`) or `statuses:write` for fine-grained tokens.

## What We're NOT Doing

- **Policy hierarchy** (org → team → repo inheritance) — deferred to Phase 5+ pending adoption data
- **Deploy gates** (pre-deploy checks, auto-rollback) — separate feature, not enforcement MVP
- **Compliance dashboard with export** — deferred to Phase 5+ pending real policy usage
- **Post-deploy verification** — out of scope entirely
- **GitHub App installation flow** — using existing PAT-based auth
- **Conflict detection between policies** — future enhancement once multi-policy is common

## Implementation Approach

**4 phases, each independently shippable:**

1. **Backend Foundation** — `set_commit_status` action, policies DB table, policy CRUD API, synchronous enforcement engine
2. **Policy Creation UI** — 4-step policy builder, template library, sidebar navigation
3. **Violation UX & Advisory Mode** — public violation detail page, GitHub status formatting, advisory → warn → block progression
4. **Override & Safety** — emergency bypass, policy circuit breaker, fail-open defaults

---

## Phase 1: Backend Foundation

### Overview
Add the `set_commit_status` GitHub action, create the `policies` database table, build the policy CRUD API, and implement a synchronous enforcement engine that evaluates policies when PR webhooks arrive.

### Implementation

#### 1.1 GitHub `set_commit_status` Action
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: Add `set_commit_status` to the `actions` array and implement it in `executeAction()`

**File**: `apps/api/src/modules/integrations/base.provider.ts`
**Changes**: Extend `ProviderContext` type to include `sha` for commit status operations

```typescript
// Update ProviderContext (currently { repo?: string; channel?: string; prNumber?: number })
export interface ProviderContext {
  repo?: string;
  channel?: string;
  prNumber?: number;
  sha?: string; // commit SHA for status checks
}
```

Add to `actions` array (after line 27):
```typescript
{
  name: 'set_commit_status',
  description: 'Set commit status check on a PR',
  params: [
    { name: 'sha', description: 'Commit SHA to set status on', type: 'string', required: true },
    { name: 'state', description: 'pending | success | failure | error', type: 'string', required: true },
    { name: 'context', description: 'Status check name (e.g. TinyOps/require-tests)', type: 'string', required: true },
    { name: 'description', description: 'Short description shown in GitHub', type: 'string', required: true },
    { name: 'target_url', description: 'URL for "Details" link', type: 'string', required: false },
  ],
}
```

Update `executeAction()` signature to use extended `ProviderContext` — this must be updated at **three layers**:
1. `base.provider.ts` — abstract `executeAction` signature: `context?: ProviderContext`
2. `github.provider.ts` — concrete implementation: `context?: ProviderContext`
3. `integrations.service.ts` — intermediary `executeAction` method (line ~155): widen context param from `{ repo?: string }` to `ProviderContext`

```typescript
async executeAction(creds: IntegrationCredentials, method: string, params: Record<string, unknown>, context?: ProviderContext): Promise<ActionResult> {
```

Add case in `executeAction()` switch (after the `add_label` case):
```typescript
case 'set_commit_status': {
  const sha = (params.sha as string) ?? context?.sha;
  if (!sha) return { success: false, error: 'No commit SHA provided' };
  const validStates = ['pending', 'success', 'failure', 'error'];
  const state = params.state as string;
  if (!validStates.includes(state)) return { success: false, error: `Invalid state: ${state}` };
  const desc = String(params.description ?? '');
  await this.httpPost(
    `https://api.github.com/repos/${repo}/statuses/${sha}`,
    {
      state,
      context: params.context ?? 'TinyOps',
      description: desc.length > 140 ? desc.slice(0, 137) + '...' : desc,
      target_url: params.target_url ?? undefined,
    },
    h,
  );
  return { success: true, data: { statusSet: true, sha, state } };
}
```

#### 1.2 Policies Database Schema
**File**: `packages/db/src/schema/policies.ts` (new file)
**Changes**: New Drizzle table definition for policies

```typescript
import { pgTable, uuid, varchar, text, jsonb, boolean, integer, timestamp, index, unique } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';

export const policies = pgTable(
  'policies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull(),
    description: text('description'),
    type: varchar('type', { length: 20 }).notNull(), // 'pr' | 'deploy' | 'org'
    enforcementLevel: varchar('enforcement_level', { length: 20 }).notNull().default('advisory'),
    // 'advisory' (log only, info status) | 'warn' (comment + neutral status) | 'block' (failing status)
    conditions: jsonb('conditions').notNull(), // Array of ConditionConfig objects with AND/OR logic
    repos: jsonb('repos').notNull().default(sql`'[]'::jsonb`), // string[] — empty = all repos
    message: text('message'), // Custom violation message template
    templateId: varchar('template_id', { length: 64 }), // If created from a template
    isActive: boolean('is_active').default(true),
    advisoryStartedAt: timestamp('advisory_started_at', { withTimezone: true }),
    // Advisory period tracking — promoted to warn/block only after observation
    evaluationCount: integer('evaluation_count').default(0),
    passCount: integer('pass_count').default(0),
    failCount: integer('fail_count').default(0),
    lastEvaluatedAt: timestamp('last_evaluated_at', { withTimezone: true }),
    circuitBreakerTrippedAt: timestamp('circuit_breaker_tripped_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_policies_org_id').on(table.orgId),
    index('idx_policies_org_active')
      .on(table.orgId, table.isActive)
      .where(sql`${table.isActive} = true`),
    unique('uq_policies_org_slug').on(table.orgId, table.slug),
  ],
);
```

**File**: `packages/db/src/schema/policy-evaluations.ts` (new file)
**Changes**: Audit log for every policy evaluation

```typescript
import { pgTable, uuid, varchar, jsonb, boolean, text, integer, timestamp, index } from 'drizzle-orm/pg-core';
import { policies } from './policies';
import { organizations } from './organizations';

export const policyEvaluations = pgTable(
  'policy_evaluations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    policyId: uuid('policy_id')
      .references(() => policies.id, { onDelete: 'cascade' })
      .notNull(),
    repo: varchar('repo', { length: 255 }).notNull(),
    prNumber: integer('pr_number').notNull(),
    sha: varchar('sha', { length: 40 }).notNull(),
    passed: boolean('passed').notNull(),
    enforcementLevel: varchar('enforcement_level', { length: 20 }).notNull(),
    conditionResults: jsonb('condition_results').notNull(), // per-condition pass/fail detail
    statusPosted: varchar('status_posted', { length: 20 }), // GitHub status state that was set
    violationMessage: text('violation_message'),
    overrideBy: uuid('override_by'), // user who bypassed, if any
    overrideReason: text('override_reason'),
    durationMs: integer('duration_ms'),
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_policy_evals_org').on(table.orgId),
    index('idx_policy_evals_policy').on(table.policyId),
    index('idx_policy_evals_repo_pr').on(table.repo, table.prNumber),
    index('idx_policy_evals_sha').on(table.sha),
    index('idx_policy_evals_policy_time').on(table.policyId, table.evaluatedAt),
  ],
);
```

**File**: `packages/db/src/schema/index.ts`
**Changes**: Export new tables

```typescript
// Add after existing exports:
export { policies } from './policies';
export { policyEvaluations } from './policy-evaluations';
```

Generate migration with `drizzle-kit generate`, then apply with `db:migrate`.

#### 1.3 Policy Types
**File**: `packages/shared/src/types/policy.ts` (new file)

```typescript
import type { ConditionConfig } from './rule';

export type PolicyType = 'pr' | 'deploy' | 'org';
export type EnforcementLevel = 'advisory' | 'warn' | 'block';

export interface PolicyConditionGroup {
  logic: 'and' | 'or';
  conditions: ConditionConfig[];
}

export interface Policy {
  id: string;
  orgId: string;
  name: string;
  slug: string;
  description?: string;
  type: PolicyType;
  enforcementLevel: EnforcementLevel;
  conditions: PolicyConditionGroup;
  repos: string[]; // empty = all repos
  message?: string; // custom violation message with template variables
  templateId?: string;
  isActive: boolean;
  advisoryStartedAt?: string;
  evaluationCount: number;
  passCount: number;
  failCount: number;
  lastEvaluatedAt?: string;
  circuitBreakerTrippedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PolicyEvaluation {
  id: string;
  policyId: string;
  repo: string;
  prNumber: number;
  sha: string;
  passed: boolean;
  enforcementLevel: EnforcementLevel;
  conditionResults: ConditionEvalResult[];
  statusPosted?: string;
  violationMessage?: string;
  overrideBy?: string;
  overrideReason?: string;
  durationMs?: number;
  evaluatedAt: string;
}

export interface ConditionEvalResult {
  condition: ConditionConfig;
  passed: boolean;
  actualValue: unknown;
  message: string; // human-readable "PR has 12 files, but limit is 10"
}

export interface PolicyTemplate {
  id: string;
  name: string;
  description: string;
  type: PolicyType;
  conditions: PolicyConditionGroup;
  message: string;
  requiredIntegrations: string[];
}
```

**File**: `packages/shared/src/types/index.ts`
**Changes**: Export new types

```typescript
export * from './policy';
```

#### 1.4 Policy Templates
**File**: `packages/shared/src/constants/policy-templates.ts` (new file)

```typescript
import type { PolicyTemplate } from '../types/policy';

export const POLICY_TEMPLATES: PolicyTemplate[] = [
  {
    id: 'require-tests',
    name: 'Require test files',
    description: 'PRs must include at least one test file',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.files', operator: 'any_match', value: '*.test.*' }],
    },
    message: 'This PR needs test files. Your team requires tests for all changes.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'max-pr-size',
    name: 'Limit PR size',
    description: 'PRs must be under 500 lines changed',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.lines_changed', operator: 'lte', value: 500 }],
    },
    message: 'This PR has {{actual_value}} lines changed. Your team limits PRs to 500 lines. Consider splitting into smaller PRs.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'require-review',
    name: 'Require approval',
    description: 'PRs must have at least one approving review',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.review_status', operator: 'eq', value: 'approved' }],
    },
    message: 'This PR needs an approving review before merge.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'require-labels',
    name: 'Require labels',
    description: 'PRs must have at least one label',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'github', check: 'pr.labels', operator: 'is_not_empty' }],
    },
    message: 'This PR needs at least one label for categorization.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'no-oversized-unlabeled',
    name: 'Large PRs need architecture label',
    description: 'PRs over 300 lines must have an "architecture" label',
    type: 'pr',
    conditions: {
      logic: 'or',
      conditions: [
        { provider: 'github', check: 'pr.lines_changed', operator: 'lte', value: 300 },
        { provider: 'github', check: 'pr.labels', operator: 'contains', value: 'architecture' },
      ],
    },
    message: 'Large PRs (300+ lines) require an "architecture" label. Add the label or split the PR.',
    requiredIntegrations: ['github'],
  },
  {
    id: 'cost-budget-check',
    name: 'Vercel budget guard',
    description: 'Block merges when Vercel spend exceeds budget',
    type: 'pr',
    conditions: {
      logic: 'and',
      conditions: [{ provider: 'vercel', check: 'billing.mtd', operator: 'lte', value: 500 }],
    },
    message: 'Vercel spend is {{actual_value}}. Your team has set a $500 monthly budget limit. Contact your billing admin.',
    requiredIntegrations: ['github', 'vercel'],
  },
];
```

#### 1.5 Plan Limits Update
**File**: `packages/shared/src/constants/limits.ts`
**Changes**: Add `maxPolicies` to each plan

```typescript
export const PLAN_LIMITS = {
  free: { maxRules: 5, maxExecutionsPerDay: 100, integrations: 2, minPollIntervalMin: 15, maxProtectedRepos: 1, maxPolicies: 2 },
  pro: { maxRules: 50, maxExecutionsPerDay: 5000, integrations: 10, minPollIntervalMin: 5, maxProtectedRepos: 10, maxPolicies: 20 },
  team: { maxRules: -1, maxExecutionsPerDay: 25000, integrations: -1, minPollIntervalMin: 1, maxProtectedRepos: -1, maxPolicies: -1 },
  business: { maxRules: -1, maxExecutionsPerDay: -1, integrations: -1, minPollIntervalMin: 1, maxProtectedRepos: -1, maxPolicies: -1 },
} as const;
```

#### 1.6 Policy Service (CRUD)
**File**: `apps/api/src/modules/policies/policies.service.ts` (new file)
**Changes**: CRUD operations for policies with plan limit enforcement

Key methods:
- `create(orgId, input)` — validate plan limit, verify GitHub integration has `repo` scope (for classic PATs) or `statuses:write` (for fine-grained tokens) before allowing creation, generate slug, set `advisoryStartedAt` to now, insert
- `findAll(orgId)` — list policies for org, join evaluation counts
- `findById(id)` — single policy with stats
- `findByOrgAndRepo(orgId, repo)` — active policies matching a repo (or targeting all repos)
- `update(id, input)` — update policy, reset advisory period if enforcement level changes
- `delete(id)` — soft delete (set `isActive: false`) or hard delete
- `updateStats(id, passed)` — increment `evaluationCount` + `passCount`/`failCount`, set `lastEvaluatedAt`

#### 1.7 Condition Group Evaluation
**File**: `apps/api/src/modules/engine/condition.service.ts`
**Changes**: Add `evaluateGroup()` method for multi-condition AND/OR evaluation

The existing `evaluate()` method handles a single `ConditionConfig` against a single data value. Policies need to evaluate a `PolicyConditionGroup` where each condition may require different data from different providers.

New method:
```typescript
evaluateGroup(
  group: PolicyConditionGroup,
  dataMap: Map<string, unknown>, // key = "provider:check", value = fetched data
): { passed: boolean; results: ConditionEvalResult[] }
```

Logic:
- Iterate `group.conditions`, calling `evaluate(condition, dataMap.get(condition.provider + ':' + condition.check))` for each
- For `logic: 'and'`: all must pass. Short-circuit on first failure.
- For `logic: 'or'`: any can pass. Short-circuit on first success.
- Build a `ConditionEvalResult` per condition with `{ condition, passed, actualValue, message }` where `message` is human-readable (e.g., "PR has 650 lines changed, limit is 500")
- If a condition's data is missing from `dataMap` (fetch failed), treat as fail-open: the condition passes with message "Data unavailable — skipped"

#### 1.8 Enforcement Service (Synchronous Evaluation)
**File**: `apps/api/src/modules/policies/enforcement.service.ts` (new file)
**Changes**: Synchronous policy evaluation for PR webhooks. This is the critical new path — it does NOT use BullMQ.

**Dependencies**: Inject `IntegrationsService` (for credential resolution + data fetching + action execution), `ConditionService` (for group evaluation), `PoliciesService` (for policy lookup + stats).

**Credential resolution**: The enforcement service calls `integrationsService.executeAction(orgId, 'github', 'set_commit_status', params, { repo, sha })` to post statuses, and `integrationsService.fetchData(orgId, provider, check, context)` to fetch condition data. `IntegrationsService` handles credential lookup and decryption internally — no direct token access needed.

```
evaluatePoliciesForPR(orgId, repo, prNumber, sha, prData):
  0. Start aggregate timer (5-second deadline via AbortController)
  1. Find all active policies matching this repo
  2. Fetch condition data for all unique provider:check pairs across all policies
     - Deduplicate: if 3 policies all check 'github:pr.files', fetch once
     - Use integrationsService.fetchData(orgId, provider, check, { repo, prNumber })
     - Each fetch wrapped in try/catch — on error, store null (fail-open)
     - Run fetches in parallel (Promise.allSettled)
     - Result: Map<string, unknown> keyed by "provider:check"
  3. Evaluate all policies in parallel (Promise.allSettled):
     For each policy:
     a. Check circuit breaker — skip if tripped
     b. Call conditionService.evaluateGroup(policy.conditions, dataMap)
     c. Build human-readable violation message
     d. Record PolicyEvaluation in database
     e. Determine GitHub status state based on enforcementLevel:
        - 'advisory' → 'success' (info only, always passes)
        - 'warn' → 'success' (passes, but posts PR comment)
        - 'block' → 'failure' (blocks merge)
     f. Post commit status via integrationsService.executeAction(orgId, 'github', 'set_commit_status', ...)
        - Truncate description to 140 chars with ellipsis if needed
     g. If check deadline exceeded: abort remaining, post 'success' with "Check timed out" for unevaluated policies
  4. Return evaluation results array
```

Key design decisions:
- **Synchronous with aggregate timeout**: Runs inline when webhook arrives, not queued. 5-second aggregate deadline via `AbortController`. If exceeded, all remaining policies get `success` status with "Check timed out" description.
- **Data deduplication**: Fetch each unique `provider:check` once, share data across policies. 3 policies checking `pr.files` = 1 API call, not 3.
- **Fail-open**: If any evaluation errors (API timeout, etc.), post `success` status with "check unavailable" description. Never block on infrastructure failure.
- **Circuit breaker**: If a policy fails >80% of evaluations in the last hour (queried from `policy_evaluations` table with `evaluatedAt` filter, NOT the aggregate counters on the policy row), auto-trip and post `success`. Notify org admin.
- **Per-policy status**: Each policy gets its own GitHub status context (`TinyOps/[policy-slug]`), so multiple policies show as separate checks.

#### 1.9 GitHub Webhook Handler for PR Events
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts` (new file)
**Changes**: New endpoint for receiving GitHub PR webhooks specifically for policy enforcement. Separate from the existing rule webhook handler because this needs synchronous processing.

```
POST /api/webhooks/github/:orgId
```

**Webhook secret provisioning**: When an org enables their first policy, generate a unique `policyWebhookSecret` and store it on the `organizations` table (new column). This secret is used for GitHub webhook signature verification (`X-Hub-Signature-256`). Display it once during setup and allow regeneration from settings.

This endpoint:
1. Verifies `X-Hub-Signature-256` using the org's `policyWebhookSecret` (HMAC-SHA256)
2. Deduplicates using `X-GitHub-Delivery` header as idempotency key (pattern: `policy:{orgId}:{deliveryId}`). Check `policy_evaluations` for existing SHA+policyId to prevent duplicate processing on retries.
3. Parses the PR event (opened, synchronize, reopened, labeled, unlabeled, review_submitted)
4. Extracts repo, PR number, head SHA, PR data
5. Calls `enforcement.service.evaluatePoliciesForPR()`
6. Returns 200 immediately (even if evaluation is still running — fire-and-forget the status posting)

**Relationship to existing webhook endpoint**: The existing `/api/webhooks/rules/:ruleId` endpoint handles per-rule webhooks from any source. The new `/api/webhooks/github/:orgId` endpoint is specifically for org-level GitHub webhooks that trigger policy enforcement. Future work (post-MVP) could unify these into a single org webhook that routes to both rules and policies internally.

**Webhook setup guidance** (shown in policy creation UI, Step 4 completion screen):
1. Copy-paste webhook URL with org ID pre-filled
2. Checklist of events to subscribe to: `pull_request` (with sub-events: opened, synchronize, reopened, labeled, unlabeled)
3. Copy-paste webhook secret
4. "Verify connection" button that sends a test ping and confirms receipt
5. Status indicator on policy detail page: "Waiting for first webhook" → "Connected (last received [time])" using `lastWebhookReceivedAt` pattern from existing rules UI
6. If no webhook received after 10 minutes post-creation, show a yellow banner: "Webhook not yet connected — follow setup instructions"

#### 1.10 Policy CRUD API Controller
**File**: `apps/api/src/modules/policies/policies.controller.ts` (new file)
**Changes**: REST endpoints for policy management

```
POST   /api/policies              — Create policy
GET    /api/policies              — List policies for org
GET    /api/policies/:id          — Get policy detail with stats
PUT    /api/policies/:id          — Update policy
DELETE /api/policies/:id          — Delete policy
POST   /api/policies/:id/activate — Activate policy
POST   /api/policies/:id/deactivate — Deactivate policy
POST   /api/policies/:id/promote  — Promote enforcement level (advisory → warn → block)
GET    /api/policies/:id/evaluations — List evaluations for policy
GET    /api/policies/templates     — List available templates
```

All endpoints protected by `@UseGuards(JwtGuard, OrgGuard)`.

#### 1.11 Policy Module Registration
**File**: `apps/api/src/modules/policies/policies.module.ts` (new file)
**Changes**: NestJS module wiring

Register `PoliciesService`, `EnforcementService`, `PoliciesController`, `PolicyWebhookController`. Import `IntegrationsModule` for GitHub provider access and `EngineModule` for `ConditionService`.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **GitHubProvider.set_commit_status**: Verify correct API call with state/context/description/target_url. Test invalid states rejected. Test missing SHA error.
- **EnforcementService.evaluatePoliciesForPR**: Test single policy pass/fail. Test multiple policies (each gets own status). Test circuit breaker trip. Test fail-open on API error. Test advisory vs warn vs block status mapping.
- **PoliciesService.create**: Test plan limit enforcement. Test slug generation. Test advisory timestamp set.
- **PolicyConditionGroup evaluation**: Test AND logic (all must pass). Test OR logic (any can pass).

#### Integration Tests
- **Policy CRUD API**: Create, read, update, delete, list. Verify auth guards. Verify plan limits.
- **Policy webhook handler**: Receive PR event, evaluate policy, verify status posted. Test re-evaluation on `synchronize` event (new push).

### Success Criteria

#### Automated Verification
- [x] `drizzle-kit generate` produces clean migration for `policies` and `policy_evaluations` tables
- [ ] All unit tests pass for enforcement service and GitHub status action
- [ ] API integration tests pass for policy CRUD endpoints
- [x] TypeScript compiles with no errors (`tsc --noEmit`)
- [x] Linting passes

#### Manual Verification
- [ ] Create a policy via API → verify row in database
- [ ] Send a mock PR webhook → verify GitHub commit status appears on the PR
- [ ] Policy in advisory mode → status shows "success" with informational description
- [ ] Policy in block mode + condition fails → status shows "failure" with violation description
- [ ] API error during evaluation → status shows "success" with "check unavailable" (fail-open)

---

## Phase 2: Policy Creation UI

### Overview
Build the frontend policy management pages: sidebar navigation, policy dashboard/list, 4-step policy creation flow, and policy detail view.

### Implementation

#### 2.1 Sidebar Navigation Update
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add "Enforcement" section between "Protection" and "Tools"

Insert new section at index 2 (after Protection):
```typescript
{
  title: 'Enforcement',
  items: [
    { label: 'Policies', href: '/policies', icon: Shield },
  ],
},
```

Add `Shield` to lucide-react imports.

#### 2.2 API Client Methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add policy API methods

```typescript
// Policies
getPolicies(): Promise<Policy[]>
getPolicy(id: string): Promise<Policy>
createPolicy(input: CreatePolicyInput): Promise<Policy>
updatePolicy(id: string, input: UpdatePolicyInput): Promise<Policy>
deletePolicy(id: string): Promise<void>
activatePolicy(id: string): Promise<Policy>
deactivatePolicy(id: string): Promise<Policy>
promotePolicy(id: string): Promise<Policy>
getPolicyEvaluations(id: string, params?: { page?: number }): Promise<PaginatedResult<PolicyEvaluation>>
getPolicyTemplates(): Promise<PolicyTemplate[]>
```

#### 2.3 Policy Dashboard / List Page
**File**: `apps/web/src/app/(dashboard)/policies/page.tsx` (new file)

Layout matches the rules list page pattern (`rules/page.tsx`):
- **Header**: "Policies" title, "Create Policy" button (accent, links to `/policies/new`)
- **Stat cards** (4-up row): Total Policies, Active, Warnings (warn-level violations this week), Protected Repos
- **Filter chips**: All / PR Policies / Active / Advisory
- **Policy list**: CSS grid table matching rules page pattern
  - Desktop columns (5): Status dot + Name + description | Type badge | Enforcement badge | Compliance | Actions menu
  - Status dot colors paired with text label: green + "Active" = passing, amber + "Warning" = has warnings, red + "Requires action" = blocking failures, gray + "Paused" = inactive
  - Enforcement badges use "protection" labels: `Observe` (muted), `Warn` (warning color), `Require` (accent color — not danger, since it's protective)
  - Compliance: 4px-height inline progress bar (accent fill, surface-tertiary background) + percentage text. Bar width = `passCount / evaluationCount * 100%`. Shows "No data" in muted text if `evaluationCount === 0`.
  - Row hover: `hover:bg-surface-secondary/50`
  - Animated entries with Framer Motion (stagger 0.03, duration 0.2)
  - **Responsive**: On `< md`, collapse to 2-column layout: Name + status dot | Actions menu. Type, enforcement, and compliance move into the name cell as stacked secondary text. Follow existing rules page `hidden md:inline-flex` pattern.
  - Follows existing `rules/page.tsx` ARIA patterns: `role="list"`, `role="listitem"`, keyboard-navigable filter chips with arrow keys
- **Empty state**: Shield icon, "No policies yet", description explaining enforcement, CTA to create first policy + "Browse templates" secondary action
- **Plan limit state**: When policy count reaches plan limit, show banner: "You've reached the [plan] limit of [N] policies. Upgrade to add more." Disable "Create Policy" button with tooltip.
- **Loading state**: 3 skeleton rows

#### 2.4 Policy Creation Flow (4-Step Builder)
**File**: `apps/web/src/app/(dashboard)/policies/new/page.tsx` (new file)

Extends the rule builder pattern from `rules/new/page.tsx`:

```typescript
const steps = [
  { id: 1, label: 'Type', description: 'What kind of policy?' },
  { id: 2, label: 'Conditions', description: 'What should be checked?' },
  { id: 3, label: 'Enforcement', description: 'How should it be enforced?' },
  { id: 4, label: 'Scope', description: 'Where does it apply?' },
];
```

**Step 1 — Policy Type**:
- Template picker: 3 type cards (PR Policy / Deploy Gate / Org Rule) with icons
- Below: "Popular templates" grid showing `POLICY_TEMPLATES` — click to auto-fill steps 2-3
- Component: `PolicyTypePicker` (new, modeled on `TriggerPicker`)

**Step 2 — Conditions (Clause Builder)**:
- Reuses `ConditionEditor` component with wrapping for AND/OR logic
- Each condition is a row: `[Provider] [Check] [Operator] [Value]`
- "Add condition" button appends another row
- AND/OR segmented control between condition rows
- Component: `ClauseBuilder` (new, wraps multiple `ConditionEditor` instances)

**Step 3 — Enforcement Level**:
- 3 radio cards (same pattern as trigger picker). Internal types are `advisory | warn | block` but user-facing labels use "protection" language:
  - **Observe** (internal: `advisory`) — "Watch only. See what would be flagged without affecting merges." (default, recommended badge)
  - **Warn** (internal: `warn`) — "Comment on PRs and send notifications, but allow merge."
  - **Require** (internal: `block`) — "Protect this repo. PRs must pass all conditions before merge."
- Custom violation message editor with template variable pills (`{{pr.lines_changed}}`, `{{pr.author}}`, etc.)
- Component: `EnforcementPicker` (new, modeled on `TriggerPicker`)

**Step 4 — Scope**:
- Segmented control: "All repositories" / "Specific repositories"
- If specific: repo picker (reuse `useGitHubRepos` hook pattern)
- Policy name field (auto-generated from template if used, editable)
- Review summary card showing all selections
- Component: `ScopePicker` (new, uses `useGitHubRepos`)

**Submission**: Calls `apiClient.createPolicy()` → redirects to `/policies/[id]`

#### 2.5 Policy Detail Page
**File**: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` (new file)

Layout:
- **Header**: Back arrow, policy name, type badge, enforcement level badge, active/inactive toggle
- **Stat row** (3 stat cards): Compliance rate (pass/total), Evaluations this week, Protected repos count
- **Tabs** (reuse `Tabs` component): Overview | Evaluations | Settings
  - **Overview tab**: Read-only display of conditions, enforcement level, scope, message template. "Promote" CTA if in advisory (e.g., "This policy has been observing for 7 days with 95% pass rate. Ready to promote to Warn?")
  - **Evaluations tab**: Table of recent evaluations using `EvaluationRow` component — [Repo, PR #, SHA (truncated), Passed/Failed, Status Posted, Time]. Click row → links to violation detail page. Filter by passed/failed. **Empty state**: "No evaluations yet — this policy will evaluate PRs once the webhook is connected." Shows setup checklist link if webhook not yet received.
  - **Settings tab**: Edit form (same as creation flow but pre-filled), delete button with confirmation modal

#### 2.6 New Components

| Component | File | Based On |
|-----------|------|----------|
| `PolicyTypePicker` | `apps/web/src/components/policy-builder/policy-type-picker.tsx` | `TriggerPicker` |
| `ClauseBuilder` | `apps/web/src/components/policy-builder/clause-builder.tsx` | Multiple `ConditionEditor` with AND/OR |
| `EnforcementPicker` | `apps/web/src/components/policy-builder/enforcement-picker.tsx` | `TriggerPicker` radio cards |
| `ScopePicker` | `apps/web/src/components/policy-builder/scope-picker.tsx` | `useGitHubRepos` hook |
| `PolicyCard` | `apps/web/src/components/policy-builder/policy-card.tsx` | Rule list row pattern |
| `EvaluationRow` | `apps/web/src/components/policy-builder/evaluation-row.tsx` | Rule list row + left-border color pattern |
| `EnforcementBadge` | `apps/web/src/components/ui/enforcement-badge.tsx` | `Badge` component |
| `MessageEditor` | `apps/web/src/components/policy-builder/message-editor.tsx` | New — contenteditable with pill insertion |

**MessageEditor interaction design**: A `contenteditable` div (not a plain `<textarea>`) that supports inline template variable pills:
- Type freely for plain text
- Click a variable from a dropdown/palette below the editor to insert a pill at cursor position
- Pills render as inline `<span>` elements styled like `template-var-pill` (rounded, accent bg, monospace text)
- Backspace at a pill boundary deletes the entire pill
- Serializes to string with `{{variable_name}}` syntax for storage
- Available variables: `{{pr.author}}`, `{{pr.lines_changed}}`, `{{pr.files_count}}`, `{{actual_value}}`, `{{policy.name}}`

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **ClauseBuilder**: Renders conditions, adds/removes rows, toggles AND/OR
- **EnforcementPicker**: Selects levels, shows descriptions, default is advisory
- **ScopePicker**: Toggles all/specific, selects repos
- **PolicyCard**: Renders status dot, badges, compliance percentage

#### Integration Tests
- **Policy creation flow**: Step through all 4 steps, submit, verify API call
- **Policy list page**: Renders policies, filters work, empty state shown when none

### Success Criteria

#### Automated Verification
- [ ] All component tests pass
- [x] TypeScript compiles with no errors
- [x] Linting passes
- [x] Next.js builds without errors

#### Manual Verification
- [ ] Sidebar shows "Enforcement" section with "Policies" link
- [ ] Empty state renders when no policies exist
- [ ] 4-step creation flow completes successfully
- [ ] Template selection auto-fills conditions and message
- [ ] Policy detail page shows stats and evaluations
- [ ] Advisory → Warn promotion prompt appears after observation period

---

## Phase 3: Violation UX & Advisory Mode

### Overview
Build the developer-facing violation experience: public violation detail page (no login required), GitHub status formatting with clear "what failed / how to fix" messaging, and the advisory → warn → block progression with observation period tracking.

### Implementation

#### 3.1 Public Violation Detail Page
**File**: `apps/web/src/app/violations/[id]/page.tsx` (new file)

This page is **public** — no authentication required. It's the `target_url` in GitHub commit statuses. When a developer clicks "Details" on a failing/advisory check in GitHub, they land here.

Layout (standalone, no sidebar — uses marketing layout or minimal chrome):
- **Left border color**: 4px accent (advisory/pass), warning (warn), danger (block/fail)
- **Header**: TinyOps logo, policy name, enforcement level badge
- **"What was checked"** section: Policy description + conditions in plain language
  - e.g., "Your team requires test files in every PR"
- **"What happened"** section: Specific evaluation result
  - e.g., "No files matching `*.test.*` were found in this PR's 8 changed files"
  - Shows actual value vs. expected value
- **"How to fix"** section: Actionable instructions from the policy message template
  - e.g., "Add test files for your changes, then push to re-trigger the check"
  - Explicitly state what triggers re-evaluation: "Push a new commit to re-trigger all policy checks automatically"
- **"Need help?"** section:
  - "View this policy" link (requires login, goes to `/policies/[policyId]`)
  - "Request override" link (if enforcement level is `block`)
  - "Contact your team" — shows org owner name
- **Footer**: "Powered by TinyOps — protect your dev workflow"
- **Language rules**: Never say "error" or "blocked" — say "needs attention", "your team requires", "protected by"

**Accessibility requirements** (this page is public, accessed by all developers including those using assistive technology):
- Semantic HTML: `<main>`, `<article>`, `<section>` with proper heading hierarchy (`h1` = policy name, `h2` = section titles)
- Status communicated via `aria-live="polite"` region for dynamic updates (e.g., override request status)
- Left border color paired with text label and icon (not color-only): checkmark icon + "Passing" for green, warning icon + "Needs attention" for amber, shield icon + "Action required" for red
- Focus-visible styles on all interactive elements (override request button, links)
- All badge/status indicators include `aria-label` with full text (not just color)
- Keyboard navigable: tab through all interactive elements in logical order

**Responsive design** (developers click "Details" from GitHub mobile app):
- Single-column layout at all breakpoints — no grid to collapse
- Max-width `640px` centered with `px-4` padding on mobile
- Section cards stack vertically with `gap-4`
- Touch targets minimum 44x44px for override button and links
- Font sizes: minimum `text-sm` (14px) for body, `text-base` (16px) for section headers
- Left border visible on all breakpoints (no `hidden` classes)

#### 3.2 Violation API Endpoint
**File**: `apps/api/src/modules/policies/violations.controller.ts` (new file)

```
GET /api/violations/:evaluationId (public, no auth)
```

Returns the policy evaluation with policy details, formatted condition results, and fix instructions. Rate-limited to prevent abuse.

#### 3.3 GitHub Status Formatting
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Format commit status descriptions for GitHub

Status format per enforcement level:
- **Advisory** (always `success`):
  - Passed: `TinyOps/[slug] ✓ — All checks passing`
  - Would fail: `TinyOps/[slug] ℹ — Advisory: [short reason]`
  - `target_url`: violation detail page
- **Warn** (always `success`, but posts PR comment):
  - Passed: `TinyOps/[slug] ✓ — All checks passing`
  - Failed: `TinyOps/[slug] ⚠ — [short reason] (warning only)`
  - Also posts a PR comment via `github.pr_comment` with formatted violation details
- **Block** (`failure` when fails):
  - Passed: `TinyOps/[slug] ✓ — All checks passing`
  - Failed: `TinyOps/[slug] ✗ — [short reason]`
  - `target_url`: violation detail page with "How to fix" section

Description max length: 140 characters (GitHub truncates beyond this).

#### 3.4 Advisory Mode Observation Period
**File**: `apps/api/src/modules/policies/policies.service.ts`
**Changes**: Track advisory observation and prompt for promotion

Logic:
- When a policy is created, `advisoryStartedAt` = now, `enforcementLevel` = 'advisory'
- API adds computed field `readyToPromote: boolean` when:
  - Advisory period >= 7 days (configurable)
  - evaluationCount >= 10
  - Pass rate is calculable
- Frontend shows promotion prompt on policy detail page when `readyToPromote` is true
- `POST /api/policies/:id/promote` advances: advisory → warn → block
  - Each promotion resets the observation counters
  - Promoting to `block` requires acknowledgment (body: `{ confirm: true }`)

#### 3.5 Re-evaluation on New Push
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Handle `synchronize` event (new push to PR branch)

When GitHub sends a `pull_request.synchronize` event:
1. The head SHA has changed
2. Previous commit statuses are automatically stale (GitHub shows them on the old commit)
3. Post new `pending` status on the new SHA immediately
4. Run full evaluation against new SHA
5. Post final status (success/failure)

This ensures developers see immediate feedback when they push a fix.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Violation detail rendering**: Correct sections shown for pass/fail/advisory/block
- **GitHub status formatting**: Description under 140 chars, correct state per enforcement level
- **Advisory promotion logic**: readyToPromote false before 7 days, true after with sufficient evaluations

#### Integration Tests
- **Public violation endpoint**: Returns evaluation data without auth, 404 for invalid ID, rate limited
- **Re-evaluation flow**: Synchronize event triggers new status on new SHA

### Success Criteria

#### Automated Verification
- [ ] All tests pass
- [x] TypeScript and lint clean

#### Manual Verification
- [ ] Click "Details" on GitHub commit status → lands on public violation page
- [ ] Violation page shows "What was checked", "What happened", "How to fix"
- [ ] Violation page works without logging in to TinyOps
- [ ] Advisory policy shows ℹ info status, never blocks
- [ ] Warn policy posts PR comment but shows success status
- [ ] Block policy shows failure status when conditions fail
- [ ] Push to PR → statuses update to pending then final result
- [ ] After 7+ days of advisory, promotion prompt appears on policy detail page

---

## Phase 4: Override & Safety

### Overview
Add emergency bypass for blocked merges, policy circuit breaker (auto-disable if too many failures), and fail-open infrastructure safety. These are prerequisites before teams should use `block` enforcement level in production.

### Implementation

#### 4.1 Override Request & Approval
**File**: `packages/db/src/schema/policy-overrides.ts` (new file)

```typescript
export const policyOverrides = pgTable('policy_overrides', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  policyId: uuid('policy_id').references(() => policies.id, { onDelete: 'cascade' }).notNull(),
  evaluationId: uuid('evaluation_id').references(() => policyEvaluations.id).notNull(),
  repo: varchar('repo', { length: 255 }).notNull(),
  prNumber: integer('pr_number').notNull(),
  sha: varchar('sha', { length: 40 }).notNull(),
  requestedBy: uuid('requested_by').references(() => users.id).notNull(),
  requestReason: text('request_reason').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  // 'pending' | 'approved' | 'denied' | 'expired'
  approvedBy: uuid('approved_by').references(() => users.id),
  approvalReason: text('approval_reason'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  // Override expires after 4 hours (configurable)
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
});
```

Export in `packages/db/src/schema/index.ts`.

#### 4.2 Override API
**File**: `apps/api/src/modules/policies/overrides.controller.ts` (new file)

```
POST /api/policies/:policyId/override — Request override (requires reason, creates pending)
POST /api/overrides/:id/approve — Approve override (org admin only)
POST /api/overrides/:id/deny — Deny override
GET  /api/policies/:policyId/overrides — List overrides for policy
```

When an override is approved:
1. Record `approvedBy`, `resolvedAt`
2. Post new commit status: `success` with description "Override approved by [admin] — expires [time]"
3. Set `expiresAt` to 4 hours from now
4. Update the policy evaluation record with `overrideBy` and `overrideReason`

**Override expiration mechanism**:
- When an override is approved, enqueue a BullMQ delayed job: `{ type: 'override-expiry', overrideId, policyId, repo, prNumber, sha }` with delay = `expiresAt - now` (4 hours default)
- Worker: `apps/api/src/workers/override-expiry.worker.ts` (new file)
  - On trigger: check if override is still approved (not already denied/expired)
  - Check if the PR is still open (skip if already merged/closed)
  - Set override status to `expired`, set `resolvedAt`
  - Re-evaluate the policy for that PR/SHA
  - If still failing, re-post `failure` status
  - Notify the developer: "Override expired — policy re-evaluated"
- Register worker in `worker-main.ts` alongside existing cleanup worker

**Developer notification on override resolution**:
- When override is approved: post a GitHub PR comment "@developer Override approved by @admin — merges allowed for 4 hours"
- When override is denied: post a GitHub PR comment "@developer Override denied by @admin — [reason]"
- When override expires: post a GitHub PR comment "Override expired — policy re-evaluated"
- Also send Slack DM if Slack integration is connected (via existing `slack.send_dm` action)

#### 4.3 Policy Circuit Breaker
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Add circuit breaker logic before evaluation

```
Before evaluating a policy:
  1. Query policy_evaluations table WHERE policyId = X AND evaluatedAt > now() - interval '1 hour'
     (uses idx_policy_evals_policy_time index — NOT the aggregate counters on the policies table)
  2. If failedCount / totalCount > 0.8 AND totalCount > 5:
     - Trip the circuit breaker: set policy.circuitBreakerTrippedAt = now
     - Post 'success' status with description "TinyOps/[slug] — Check paused (investigating)"
     - Send notification to org admin: "Policy '[name]' auto-paused — failing 80%+ of evaluations"
     - Skip evaluation
  3. If circuit breaker already tripped:
     - If tripped < 30 minutes ago: skip (still cooling down)
     - If tripped > 30 minutes ago: attempt re-evaluation (half-open)
       - If passes: clear circuit breaker
       - If fails: extend trip by 30 more minutes
```

#### 4.4 Fail-Open Infrastructure Safety
**File**: `apps/api/src/modules/policies/enforcement.service.ts`
**Changes**: Wrap all evaluation in try/catch with fail-open default

```
try {
  // normal evaluation
} catch (error) {
  // Log the error
  // Post 'success' status with description "TinyOps/[slug] — Check unavailable (passed by default)"
  // Record evaluation as { passed: true, statusPosted: 'success', violationMessage: 'Evaluation error: ...' }
  // Notify org admin about degraded checks
}
```

Specific fail-open scenarios:
- GitHub API rate limit → pass with "Rate limited, check skipped"
- GitHub API timeout (>5s) → pass with "Check timed out"
- Integration credentials expired → pass with "Integration needs reconnection"
- Database error → pass with "Internal error"

#### 4.5 Org-Wide Kill Switch
**File**: `apps/api/src/modules/policies/policies.controller.ts`
**Changes**: Add endpoint to pause all enforcement

```
POST /api/policies/pause-all — Deactivate all policies for org (emergency)
POST /api/policies/resume-all — Reactivate previously-paused policies
```

When paused:
- All policies set `isActive = false`
- All pending commit statuses re-posted as `success` with "Enforcement paused by admin"
- Notification sent to org admins

#### 4.6 Override Request UI
**File**: `apps/web/src/app/violations/[id]/page.tsx`
**Changes**: Add "Request Override" flow to violation detail page

For `block` enforcement level violations:
- "Request Override" button at bottom of violation page
- Clicking opens a simple form: reason text field + submit
- After submission: shows "Override requested — waiting for admin approval"
- Admin receives notification with approve/deny links

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Circuit breaker**: Trip at >80% failure, half-open after 30min, clear on success
- **Fail-open**: Each error scenario returns success status
- **Override flow**: Request → approve → status updated. Request → deny → status unchanged. Expired override → re-evaluation.

#### Integration Tests
- **Override API**: Request, approve, deny, list. Auth checks (admin-only approve).
- **Kill switch**: Pause-all deactivates policies, resume-all reactivates.

### Success Criteria

#### Automated Verification
- [ ] All tests pass
- [x] Migration generates cleanly for `policy_overrides` table
- [x] TypeScript and lint clean

#### Manual Verification
- [ ] Developer requests override from violation page → admin gets notification
- [ ] Admin approves → commit status flips to success with override note
- [ ] Override expires → status re-evaluated
- [ ] Policy failing >80% of PRs → auto-paused with admin notification
- [ ] GitHub API error during evaluation → PR gets success status (not blocked)
- [ ] "Pause all enforcement" → all policies deactivated, all statuses flipped to success

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Use the `manage-tests` skill when implementing each phase.

**Test pyramid**:
- **Unit tests** (majority): Service methods, condition evaluation, status formatting, circuit breaker logic
- **Integration tests** (some): API endpoints, webhook handler, database operations
- **No E2E browser tests** for MVP — manual verification of UI flows

**Key testing principles**:
- Mock GitHub API calls in unit tests (use `httpPost`/`httpGet` mock)
- Test fail-open paths explicitly — every error branch must result in `success` status
- Test circuit breaker state transitions (closed → open → half-open → closed)
- Test advisory/warn/block status mapping exhaustively

## Performance Considerations

- **Synchronous evaluation path** must complete within 5 seconds. ConditionService evaluation is fast (in-memory). The bottleneck is GitHub API calls (fetching PR data + posting status). Use connection pooling and consider caching PR data for 30 seconds (same PR may trigger multiple policies).
- **Policy evaluation concurrency**: Multiple policies for the same PR can be evaluated in parallel (`Promise.allSettled`).
- **Database writes**: Policy evaluations are append-only. Add cleanup to the existing cleanup worker (`worker-main.ts:342-371`): purge `policy_evaluations` rows older than 90 days. This keeps the aggregate counters on the `policies` table as approximate lifetime totals (they are not decremented on purge — acceptable for dashboard display).
- **Circuit breaker query**: "Last 1 hour of evaluations" query should use the `idx_policy_evals_policy_time` composite index on `(policyId, evaluatedAt)`.

## Migration Notes

- **No data migration needed** — new tables only, no changes to existing tables
- **GitHub webhook setup**: Users must add the org-level webhook URL (`/api/webhooks/github/:orgId`) to their GitHub repo/org settings. The policy creation UI should show setup instructions with the URL and events to subscribe to (`pull_request`).
- **Existing rules unaffected**: The policy system is entirely separate from the rules system. Rules continue to work as before. A team could have both a rule that comments on large PRs AND a policy that blocks large PRs.

## Notification Strategy

Policy enforcement triggers notifications at specific points. Each notification has a defined channel and recipient:

| Event | Recipient | Channel | Fallback |
|-------|-----------|---------|----------|
| Policy violation (block) | PR author | GitHub PR comment + commit status | Always available via GitHub |
| Policy violation (warn) | PR author | GitHub PR comment | Always available via GitHub |
| Circuit breaker tripped | Org owner | Email (Resend, existing `email.send` action) | In-app banner on policy dashboard |
| Override requested | Org owner | Email + Slack DM (if connected) | Email only |
| Override approved/denied | Override requester | GitHub PR comment + Slack DM | GitHub PR comment |
| Override expired | Override requester | GitHub PR comment | Always available |
| Fail-open degradation | Org owner | Email | In-app banner |
| Kill switch activated | All org members | Email to org owner | In-app banner |

**Implementation**: Create `apps/api/src/modules/policies/policy-notifier.service.ts` that wraps notification dispatch. Uses existing `email.send` and `slack.send_dm` actions via `IntegrationsService`. Falls back gracefully if Slack is not connected.

## Rules vs. Policies: Conceptual Distinction

Rules and Policies are separate systems serving different purposes. This distinction must be clear in the UI:

| | Rules | Policies |
|---|-------|----------|
| **Purpose** | Automate actions (notify, label, create issues) | Gate merges (block, warn, audit) |
| **Trigger** | Schedule, webhook, or poll | PR events only (automatic) |
| **Output** | Executes an action (comment, Slack message, etc.) | Sets a GitHub commit status |
| **Blocking** | Never blocks anything | Can block merges |
| **Example** | "If PR > 7 days old, send Slack reminder" | "PRs must have test files to merge" |

**UI differentiation**:
- Sidebar: Rules live under "Tools", Policies live under "Enforcement" — separate sections
- Policy creation flow uses "protection" language ("Protect your repos", "Require tests")
- Rule creation flow uses "automation" language ("Automate workflows", "When X happens, do Y")
- If a user tries to create a policy that duplicates a rule (same condition), show a hint: "You already have a rule checking this — a policy will additionally gate merges"

## References

- Issue: #25
- Business review: `.context/reviews/business-review.md`
- Consumer review: `.context/reviews/consumer-review.md`
- UX strategy: `.context/reviews/ux-strategy.md`
- Rule engine: `apps/api/src/modules/engine/executor.service.ts`
- GitHub provider: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Webhook service: `apps/api/src/modules/webhooks/webhook.service.ts`
- Rule builder UI: `apps/web/src/app/(dashboard)/rules/new/page.tsx`
- Sidebar: `apps/web/src/components/dashboard/sidebar.tsx`
- DB schemas: `packages/db/src/schema/`
- Plan limits: `packages/shared/src/constants/limits.ts`
