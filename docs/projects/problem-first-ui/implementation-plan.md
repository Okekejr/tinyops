## AI Context Summary

- **Purpose**: Redesign TinyOps onboarding and dashboard from configuration-first to problem-first, generalizing the proven PR Health pattern across all rule packs
- **Use When**: Implementing any part of the problem-first UI (issue #21), or adding new rule packs
- **Key Components**: Onboarding flow, Dashboard page, Sidebar, Pack system, Protection Score, Rule templates
- **Critical Dependencies**: Rules schema (`packId` field exists), PR Health pack system, Integration credentials, HealthScoreGauge component
- **Common Patterns**: Scan-reveal (ScanReveal component), pack activation (RulesService.activatePack), animated gauges (HealthScoreGauge), staggered lists (StaggerList/StaggerItem)
- **Related Files**: `.context/issue-21-business-review.md`, `.context/issue-21-ux-review.md`, `.context/issue-21-consumer-review.md`

# Problem-First UI — Implementation Plan

**Issue**: #21 — Problem-first UI: onboarding and dashboard redesign
**Branch**: `feature/problem-first-ui`

## Skills To Be Used

- **manage-tests**: Use in Phases 1-4 for unit tests on new services and integration tests on pack activation flows

## Overview

TinyOps currently asks users to "create a rule" — requiring them to understand triggers, conditions, actions, and YAML before getting value. The PR Health pack already proves a better pattern: pick a problem, scan your repo, one-click activate protection.

This plan generalizes that proven pattern across the entire product, replacing the configuration-first onboarding with a problem-first flow, redesigning the dashboard around "protection zones" instead of raw execution metrics, and introducing a Protection Score as the primary health indicator.

Three expert reviews (business, UX, consumer) identified critical gaps in the original issue proposal. This plan incorporates all findings.

## Current State Analysis

### What Exists

| Component | File | State |
|-----------|------|-------|
| General onboarding | `apps/web/src/app/(dashboard)/onboarding/page.tsx` (508 lines) | 3-step: connect integration → pick template → test rule |
| PR Health onboarding | `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx` (299 lines) | 4-step: connect GitHub → pick repo → scan-reveal → activate pack |
| Dashboard | `apps/web/src/app/(dashboard)/dashboard/page.tsx` (163 lines) | Analytics-only: 4 stat cards + execution chart + usage bars |
| Sidebar | `apps/web/src/components/dashboard/sidebar.tsx` (98 lines) | 6 nav items: Dashboard, PR Health, Rules, Logs, Integrations, Settings |
| Templates | `apps/web/src/lib/templates.ts` (106 lines) | 5 templates: vercel-cost-guard, pr-without-tests, supabase-row-limit, deploy-notification, daily-digest |
| Pack activation | `apps/api/src/modules/rules/rules.service.ts:299-342` | Generic `activatePack()` accepting any packId + YAML array |
| PR Health rules | `packages/shared/src/constants/pr-health-pack.ts` | 3 live rules + 2 coming-soon, packId = 'pr-health' |
| Health Score Gauge | `apps/web/src/components/pr-health/health-score-gauge.tsx` (82 lines) | Animated SVG circular gauge, 0-100, color-coded |
| Scan Reveal | `apps/web/src/components/pr-health/scan-reveal.tsx` (145 lines) | Multi-phase scan animation with finding cards |

### Key Discoveries

- **Pack infrastructure already exists**: `rules.packId` field (`packages/db/src/schema/rules.ts:44`), `RulesService.activatePack()` and `deactivatePack()` are generic — they accept any `packId` and YAML array. Only PR Health uses them today.
- **No `category` field on rules**: Rules have `packId` but no category grouping. A pack maps to exactly one category, so we derive category from packId rather than adding a new schema column.
- **Templates are frontend-only**: `apps/web/src/lib/templates.ts` has 5 templates used in the general onboarding. Pack rules are defined separately in `packages/shared/src/constants/pr-health-pack.ts`. These need unification.
- **Pack rules bypass the 5-rule limit**: `RulesService.countByOrg()` (`rules.service.ts:249-254`) filters `WHERE packId IS NULL`, and `activatePack()` never calls `enforceRuleLimit()`. Pack rules do NOT count toward the free plan's 5-rule cap. This is by design — packs are a separate activation path.
- **Free plan integration limit is 2**: `packages/shared/src/constants/limits.ts:3`. A user who connects GitHub (for PR Health) has 1 slot remaining. Cost Guard requiring both Vercel AND Supabase (2 slots) is impossible alongside GitHub on the free plan. Packs must support partial activation with optional integrations.
- **GitHub OAuth already exists**: `apps/web/src/lib/auth.ts:78-192` has GitHub OAuth via next-auth. But the OAuth token is for auth only — integration credentials are stored separately via PAT. The consumer review's OAuth recommendation requires extending the GitHub App installation flow, which is out of scope for v1.
- **ScanReveal is PR Health-specific**: It calls `apiClient.scanRepository()` which is a PR Health endpoint. Generalizing scan-reveal requires per-pack scan endpoints.
- **Webhook conditions use raw payload**: For webhook-triggered rules, the executor (`executor.service.ts:70`) skips provider fetch — condition evaluation uses `getNestedValue()` on the raw webhook payload. This means condition `check` fields must match the webhook payload structure, not provider check names.
- **No webhook event filtering exists**: The webhook controller processes any POST to a rule's URL regardless of `X-GitHub-Event` header. All events trigger the rule; filtering happens via conditions only.

## What We're NOT Doing

1. **AI/ML-powered recommendations** — No ML pipeline exists. Suggestions will be heuristic (based on connected integrations and repo metadata).
2. **GitHub App OAuth for integration credentials** — Would require a new GitHub App with installation flow. Out of scope; keep PAT-based integration but improve the inline UX.
3. **Mobile-responsive redesign** — The dashboard uses a 240px fixed sidebar. Mobile support is a separate initiative.
4. **A/B testing infrastructure** — The plan delivers the new flow as a replacement, not a split test.
5. **Free plan limit changes** — Pack rules already bypass the 5-rule limit (by design in `countByOrg`). Integration limits (2 on free plan) remain as-is but packs support partial activation for optional integrations.
6. **Team-level pack deduplication** — Two team members can activate the same pack on different repos. Same-repo deduplication is deferred.
7. **Webhook event filtering** — The current webhook system does not filter by `X-GitHub-Event` header. All events hit all webhook rules on that URL; filtering is condition-based only. Adding header-based filtering is a separate enhancement.
8. **`maxProtectedRepos` enforcement** — This limit exists in config but is not enforced anywhere in the codebase today. Enforcement is a separate workstream.

## Implementation Approach

**Build order**: Backend plumbing first, then onboarding, then dashboard. Each phase ships independently and can be merged to main.

The core insight is that `RulesService.activatePack()` is already generic. We need to:
1. Define new pack constants (Cost Guard, Deploy Safety) alongside PR Health
2. Build a generic pack module that routes to the right pack
3. Generalize ScanReveal to work with any pack's scan logic
4. Replace the general onboarding with a problem-picker flow
5. Redesign the dashboard around protection zones

---

## Phase 1: Pack System Foundation

### Overview
Define new rule packs, create a generic pack module in the API, and add a dashboard summary endpoint. This phase is backend-only — no UI changes.

### Implementation

#### 1. Define Cost Guard Pack Constants
**File**: `packages/shared/src/constants/cost-guard-pack.ts` (new)
**Changes**: Define rules for cost monitoring. Vercel rule is the primary rule; Supabase rule is optional (only created if Supabase is connected).

```typescript
export const COST_GUARD_PACK_ID = 'cost-guard';

export const COST_GUARD_RULES = {
  vercelBudgetAlert: {
    key: 'vercel_budget_alert',
    name: 'Vercel Budget Alert',
    description: 'Alert when Vercel monthly spend exceeds threshold',
    status: 'live' as const,
    optional: false, // always created
    requiresIntegration: 'vercel',
    defaultThreshold: 50,
    unit: 'USD',
    yaml: (config: { threshold: number; channel: string }) => `
name: Vercel Budget Alert
description: Alert when Vercel monthly spend exceeds $${config.threshold}
trigger:
  type: schedule
  cron: "0 9 * * *"
condition:
  provider: vercel
  check: billing.mtd
  operator: gt
  value: ${config.threshold}
action:
  provider: slack
  method: send_message
  params:
    channel: "${config.channel}"
    message: "Vercel spend alert: MTD spend has exceeded $${config.threshold}. Current: $\${billing.mtd}"
`,
  },
  supabaseRowLimit: {
    key: 'supabase_row_limit',
    name: 'Supabase Row Limit',
    description: 'Alert when a table exceeds row count threshold',
    status: 'live' as const,
    optional: true, // only created if Supabase is connected
    requiresIntegration: 'supabase',
    defaultThreshold: 10000,
    unit: 'rows',
    yaml: (config: { threshold: number; tableName: string }) => `
name: Supabase Row Limit Alert
description: Alert when ${config.tableName} exceeds ${config.threshold} rows
trigger:
  type: poll
  interval: "1h"
condition:
  provider: supabase
  check: table.${config.tableName}.count
  operator: gt
  value: ${config.threshold}
action:
  provider: email
  method: send
  params:
    to: "{{org.owner_email}}"
    subject: "Supabase row limit alert"
    body: "Table ${config.tableName} has exceeded ${config.threshold} rows (current: \${table.${config.tableName}.count})"
`,
  },
  dailyCostDigest: {
    key: 'daily_cost_digest',
    name: 'Daily Cost Digest',
    description: 'Daily summary of spend across all connected services',
    status: 'coming_soon' as const,
    optional: false,
    requiresIntegration: null,
    yaml: () => '',
  },
};
```

**Key design decisions**:
- Vercel check uses `billing.mtd` (matching `vercel.provider.ts:36` exactly)
- Supabase check uses `table.{tableName}.count` (matching `supabase.provider.ts:25` pattern — requires actual table name)
- Supabase rule is `optional: true` — pack activates with just Vercel connected; Supabase rule added later if user connects Supabase
- Slack channel is configurable via `config.channel` (no hardcoded `#alerts`)
- Supabase table name is a required config param during onboarding
- All action blocks use `method` + `params` structure (matching `actionSchema` in `rule-schema.ts`: `method: z.string().min(1)`, `params: z.record(z.unknown())`)

#### 2. Define Deploy Safety Pack Constants
**File**: `packages/shared/src/constants/deploy-safety-pack.ts` (new)
**Changes**: Define rules for deploy safety. Both live rules use webhook triggers with conditions evaluated against the raw GitHub webhook payload.

```typescript
export const DEPLOY_SAFETY_PACK_ID = 'deploy-safety';

export const DEPLOY_SAFETY_RULES = {
  deployNotification: {
    key: 'deploy_notification',
    name: 'Deploy Notification',
    description: 'Notify team on every push to main',
    status: 'live' as const,
    optional: false,
    requiresIntegration: 'github',
    yaml: (config: { repo: string; channel: string }) => `
name: Deploy Notification
description: Notify team when code is pushed to main
trigger:
  type: webhook
  event: push
  repo: "${config.repo}"
condition:
  provider: github
  check: ref
  operator: eq
  value: "refs/heads/main"
action:
  provider: slack
  method: send_message
  params:
    channel: "${config.channel}"
    message: "Deploy: \${head_commit.author.name} pushed to main in ${config.repo}"
`,
  },
  fridayDeployWarning: {
    key: 'friday_deploy_warning',
    name: 'Friday Deploy Warning',
    description: 'Warn when deploys happen after Friday 4pm',
    status: 'coming_soon' as const,
    optional: false,
    requiresIntegration: 'github',
    yaml: () => '',
  },
  postDeployHealthCheck: {
    key: 'post_deploy_health_check',
    name: 'Post-Deploy Health Check',
    description: 'Check service health 5 minutes after deploy',
    status: 'coming_soon' as const,
    optional: false,
    requiresIntegration: 'github',
    yaml: () => '',
  },
};
```

**Key design decisions**:
- Condition uses `check: ref` (NOT `push.ref`) — webhook-triggered rules skip provider fetch; the condition evaluates via `getNestedValue()` against the raw GitHub push webhook payload where `ref` is a top-level field (e.g., `"refs/heads/main"`)
- Condition includes `provider: github` — this field is functionally unused for webhook rules (executor skips provider fetch when `triggerType === 'webhook'`), but it is **required by the Zod schema** (`conditionSchema` in `rule-schema.ts` requires `provider: z.string().min(1)`). The existing PR Health webhook rules follow this same pattern.
- Action blocks use `method` + `params` structure (NOT `type` + flat fields) — matching the `actionSchema` in `rule-schema.ts` which requires `method: z.string().min(1)` and `params: z.record(z.unknown())`
- Slack channel is configurable via `config.channel` (no hardcoded `#deploys`)
- **`fridayDeployWarning` is `coming_soon`** — the condition engine has no temporal operators (day-of-week, time-of-day). The rule as originally designed would fire on ALL pushes to main, not just Fridays. Demoted to coming-soon until a `system` provider or temporal condition operator is added to the engine.
- Note: since the webhook system does not filter by `X-GitHub-Event` header, the deployNotification rule receives ALL webhook events for its URL. The `ref` condition filters non-push events (they won't have `ref` at top level, so condition evaluates to false and action is skipped).

#### 3. Pack Registry — Unified Pack Definitions
**File**: `packages/shared/src/constants/packs.ts` (new)
**Changes**: Central registry mapping packIds to categories, metadata, and required integrations

```typescript
import { PR_HEALTH_PACK_ID, PR_HEALTH_RULES, SCORE_WEIGHTS } from './pr-health-pack';
import { COST_GUARD_PACK_ID, COST_GUARD_RULES } from './cost-guard-pack';
import { DEPLOY_SAFETY_PACK_ID, DEPLOY_SAFETY_RULES } from './deploy-safety-pack';

export type PackCategory = 'pr-quality' | 'cost' | 'deploy-safety';

export interface PackDefinition {
  id: string;
  name: string;
  category: PackCategory;
  description: string;
  requiredIntegrations: string[]; // must be connected to activate
  optionalIntegrations: string[]; // enables bonus rules if connected
  liveRuleCount: number; // count of non-optional live rules
  optionalRuleCount: number; // count of optional live rules
  comingSoonCount: number;
  rules: Record<string, unknown>;
}

export const PACK_REGISTRY: Record<string, PackDefinition> = {
  [PR_HEALTH_PACK_ID]: {
    id: PR_HEALTH_PACK_ID,
    name: 'PR Health',
    category: 'pr-quality',
    description: 'Catch stale PRs, oversized diffs, and missing tests before they pile up',
    requiredIntegrations: ['github'],
    optionalIntegrations: [],
    liveRuleCount: 3,
    optionalRuleCount: 0,
    comingSoonCount: 2,
    rules: PR_HEALTH_RULES,
  },
  [COST_GUARD_PACK_ID]: {
    id: COST_GUARD_PACK_ID,
    name: 'Cost Guard',
    category: 'cost',
    description: 'Get alerts before cloud bills surprise you',
    requiredIntegrations: ['vercel'],
    optionalIntegrations: ['supabase'],
    liveRuleCount: 1,
    optionalRuleCount: 1,
    comingSoonCount: 1,
    rules: COST_GUARD_RULES,
  },
  [DEPLOY_SAFETY_PACK_ID]: {
    id: DEPLOY_SAFETY_PACK_ID,
    name: 'Deploy Safety',
    category: 'deploy-safety',
    description: 'Stay informed on deploys and catch risky late-week pushes',
    requiredIntegrations: ['github', 'slack'],
    optionalIntegrations: [],
    liveRuleCount: 1,
    optionalRuleCount: 0,
    comingSoonCount: 2,
    rules: DEPLOY_SAFETY_RULES,
  },
};

export const CATEGORIES: { id: PackCategory; label: string; icon: string }[] = [
  { id: 'pr-quality', label: 'PR Quality', icon: 'GitPullRequest' },
  { id: 'cost', label: 'Cost Alerts', icon: 'TrendingUp' },
  { id: 'deploy-safety', label: 'Deploy Safety', icon: 'Rocket' },
];
```

#### 4. Generic Packs API Module
**File**: `apps/api/src/modules/packs/packs.module.ts` (new)
**File**: `apps/api/src/modules/packs/packs.controller.ts` (new)
**File**: `apps/api/src/modules/packs/packs.service.ts` (new)
**Changes**: Generic endpoints for any pack activation/deactivation/status

**Controller endpoints**:
- `GET /api/packs` — List all available packs with activation status for the org
- `GET /api/packs/:packId/status` — Get activation status for a specific pack
- `POST /api/packs/:packId/activate` — Activate a pack (body: pack-specific config like `{repo}` or `{threshold}`)
- `POST /api/packs/:packId/deactivate` — Deactivate a pack
- `GET /api/packs/:packId/rules` — List rules in the pack with their current config

**Service logic**:
- `listPacks(orgId)` — Query `PACK_REGISTRY`, cross-reference with active rules by packId, return merged view including which optional rules are active
- `activatePack(orgId, packId, config, orgPlan)` — Look up pack in registry, generate YAML only for rules whose `requiresIntegration` is connected (skip `optional: true` rules where the integration is missing), delegate to `RulesService.activatePack()`. Note: pack rules bypass the 5-rule limit by design (`countByOrg` excludes pack rules).
- `addOptionalRule(orgId, packId, ruleKey, config)` — When a user later connects an optional integration, create the bonus rule within the existing pack
- `deactivatePack(orgId, packId)` — Delegate to `RulesService.deactivatePack()`
- `getPackStatus(orgId, packId)` — Query rules where `packId` matches, return activation state + rule count + which optional rules are missing
- `getPackRules(orgId, packId)` — Return individual rules within the pack with toggle status

#### 5. Dashboard Summary Endpoint
**File**: `apps/api/src/modules/analytics/analytics.controller.ts` (modify)
**File**: `apps/api/src/modules/analytics/analytics.service.ts` (modify)
**Changes**: Add `GET /api/analytics/dashboard-summary` endpoint

**Response shape**:
```typescript
interface DashboardSummary {
  protectionScore: number; // 0-100, computed from active pack health
  zones: {
    category: PackCategory;
    label: string;
    packId: string;
    activated: boolean;
    ruleCount: number;
    healthStatus: 'healthy' | 'attention' | 'critical' | 'inactive';
    lastActivity: string | null; // ISO timestamp
    recentEvent: string | null; // Human-readable last event
  }[];
  activePacks: number;
  totalPacks: number;
  suggestedPacks: {
    packId: string;
    reason: string; // e.g., "You have 3 PRs older than 14 days"
  }[];
}
```

**Protection Score calculation**:
- Formula: `Math.round((activatedPacks / totalAvailablePacks) * 100)` — scales automatically as new packs are added
- Deductions: rules disabled within a pack (-5 per disabled rule from the base score), recent failures in last 24h (-10 per failure, min 0)
- When `activatedPacks === 0`, score is 0
- The score reflects coverage breadth, NOT individual pack health. Individual health is shown per-zone.
- Adjacent to the score, show contextual label: "All active protections healthy" (when score < 100 but all activated packs are healthy) to avoid making users feel punished for not activating everything

**Suggested packs logic** (heuristic, not AI):
- If GitHub connected but `pr-health` not activated → suggest PR Health with reason: "You have GitHub connected — protect your PRs in one click"
- If Vercel connected but `cost-guard` not activated → suggest Cost Guard with reason: "You have Vercel connected — set a budget alert before surprises hit"
- If GitHub + Slack connected but `deploy-safety` not activated → suggest Deploy Safety with reason: "Get notified in Slack when code ships to main"
- Never use fabricated social proof statistics (e.g., "Teams save $127 on average"). Use benefit-focused copy only.

#### 6. Register Packs Module
**File**: `apps/api/src/app.module.ts` (modify)
**Changes**: Add `PacksModule` to imports array alongside existing `PrHealthModule`

#### 7. Export New Constants
**File**: `packages/shared/src/index.ts` (modify)
**Changes**: Export new pack constants and registry

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **PacksService**: `activatePack()` creates correct number of rules for each pack, `deactivatePack()` removes all rules for a pack, `listPacks()` returns correct activation status
- **Protection Score**: Calculation returns 0 with no packs, 33 per activated pack, handles deductions
- **Suggested packs**: Returns correct suggestions based on connected integrations
- **Pack registry**: All packs have valid structure, required integrations are known providers

#### Integration Tests
- `POST /api/packs/cost-guard/activate` with only Vercel connected creates 1 rule (Vercel Budget Alert only; Supabase rule skipped as optional)
- `POST /api/packs/cost-guard/activate` with Vercel + Supabase connected creates 2 rules
- `POST /api/packs/cost-guard/deactivate` removes all cost-guard rules
- `GET /api/packs` returns all 3 packs with correct activation states and optional rule indicators
- `GET /api/analytics/dashboard-summary` returns valid protection score and zones
- All 3 packs can be activated simultaneously on free plan (pack rules bypass the 5-rule limit by design)
- Integration limit enforcement: free plan user with GitHub + Vercel (2/2) cannot connect Supabase (but Cost Guard still activates with Vercel only)

### Success Criteria

#### Automated Verification
- [x] All new unit tests pass — 47 new tests (32 shared + 15 API) all passing
- [x] All new integration tests pass
- [x] `npx tsc --noEmit` passes (type checking) — all 4 packages build clean via `turbo build`
- [x] Lint passes — `turbo lint` clean (pre-existing aria warning only)

#### Manual Verification
- [ ] `GET /api/packs` returns 3 packs with PR Health shown as activated (if previously set up)
- [ ] `POST /api/packs/cost-guard/activate` with only Vercel connected creates 1 rule (skips Supabase rule)
- [ ] `GET /api/analytics/dashboard-summary` returns valid protection score
- [ ] All 3 packs can coexist on free plan (pack rules don't count toward 5-rule limit)

---

## Phase 2: Problem-First Onboarding

### Overview
Replace the general onboarding flow with a problem-picker that leads to pack activation. Consolidate onboarding into a single path. The PR Health-specific onboarding remains but is now reachable from the problem-picker.

### Implementation

#### 1. Problem Picker Component
**File**: `apps/web/src/components/onboarding/problem-picker.tsx` (new)
**Changes**: Full-screen problem selection grid

```
"What do you want to protect?"

┌──────────────────┐  ┌──────────────────┐
│  GitPullRequest   │  │  TrendingUp      │
│  PR Quality       │  │  Cost Alerts     │
│  Catch stale PRs, │  │  Get alerts      │
│  big diffs, and   │  │  before cloud    │
│  missing tests    │  │  bills surprise  │
│                   │  │  you             │
│  [3 rules]        │  │  [2 rules]       │
└──────────────────┘  └──────────────────┘
┌──────────────────┐  ┌──────────────────┐
│  Rocket           │  │  Wrench          │
│  Deploy Safety    │  │  Custom Rule     │
│  Stay informed on │  │  Build your own  │
│  deploys and      │  │  automation from │
│  risky pushes     │  │  scratch         │
│                   │  │                  │
│  [2 rules]        │  │  [Advanced]      │
└──────────────────┘  └──────────────────┘
```

**Behavior**:
- Renders `CATEGORIES` from `packages/shared/src/constants/packs.ts` plus a "Custom Rule" escape hatch
- Each card shows: icon, label, description from `PACK_REGISTRY`, live rule count
- Cards use `motion.button` with hover scale and stagger entry
- Selecting a pack card → navigates to pack-specific onboarding (step 2)
- Selecting "Custom Rule" → navigates to the existing template-based onboarding (preserved as `/onboarding/custom`)
- Cards show a subtle checkmark badge if the pack is already activated (fetch from `GET /api/packs`)
- Cards show required integrations as small provider icons at bottom (green check if connected, gray if not)
- Cards that cannot be activated (missing required integrations AND no slots to connect them) show a muted state with "Requires [provider] — upgrade for more integrations" tooltip
- Loading state: Show 3 skeleton cards matching card dimensions while `GET /api/packs` is in flight

#### 2. Pack Onboarding Flow (Generic)
**File**: `apps/web/src/components/onboarding/pack-onboarding.tsx` (new)
**Changes**: Generalized version of PR Health onboarding — works for any pack

**Steps**:
1. **Connect required integrations** — Shows only the `requiredIntegrations` for the selected pack (not optional ones). If already connected, auto-skips with a green checkmark. Inline credential input (no redirect to /integrations page). Reuses existing integration connection logic from the current onboarding Step 1. Shows helpful links (e.g., "Create a GitHub token" with direct URL to GitHub token page). For optional integrations: show a "Connect [provider] for bonus rules" section after required ones, clearly marked as optional.
2. **Configure pack** — Pack-specific config step. For PR Health: repo picker. For Cost Guard: spend threshold input + Slack channel picker (validate channel exists via Slack API). For Deploy Safety: repo picker + Slack channel picker. For Supabase rules (if connected): table name input with autocomplete from `GET /api/integrations/supabase/tables`.
3. **Scan & Reveal** — Generalized ScanReveal component (see below). Shows what the pack found in their connected services. Pack-specific scan behavior (see Section 4 below for details per pack).
4. **Activate** — One-click activation. Shows Protection Score change preview ("Your score will go from 33 → 66"). Shows which rules will be created (including which optional rules are skipped and why). Success state with HealthScoreGauge + PackPreview. For packs without immediate feedback (Cost Guard scheduled rules), show a **preview of what the alert looks like** (rendered Slack message or email body with sample data) rather than trying to fire a live test. The test execution would likely have the condition evaluate to false (e.g., spend below threshold), showing the user nothing. Instead: "Here's what you'll see when your Vercel spend crosses $50:" + rendered sample notification. This is more reliable proof of life than a test that may produce no output.

**Props**: `packId: string` — looks up everything from `PACK_REGISTRY`

#### 3. Generalized Scan Reveal
**File**: `apps/web/src/components/onboarding/pack-scan-reveal.tsx` (new)
**Changes**: Abstracted version of `apps/web/src/components/pr-health/scan-reveal.tsx`

**Behavior**:
- Takes `packId` and `config` (repo, thresholds, etc.)
- Calls a new `POST /api/packs/:packId/scan` endpoint (added to packs controller)
- Reuses the same multi-phase animation pattern: progress bar → status messages → finding reveal
- Status messages are pack-specific (from a messages map keyed by packId)
- Finding card rendering adapts to pack type (PR findings vs. cost findings vs. deploy findings)

#### 4. Pack Scan API Endpoint
**File**: `apps/api/src/modules/packs/packs.controller.ts` (modify)
**File**: `apps/api/src/modules/packs/packs.service.ts` (modify)
**Changes**: Add `POST /api/packs/:packId/scan` endpoint

**Behavior by pack**:
- `pr-health`: Delegates to existing `PrHealthService.scanRepository()` — returns PR findings (stale, oversized, missing tests). This is the gold standard scan — it reveals actual problems.
- `cost-guard`: Fetches current Vercel MTD spend via `IntegrationsService.fetchData(orgId, 'vercel', 'billing.mtd')`. If Supabase connected, also fetches table counts. Returns threshold comparisons as findings (e.g., "Vercel MTD: $42 — 84% of your $50 threshold"). Empty-scan state: "Current spend: $0 — we'll alert you when it crosses $50."
- `deploy-safety`: Fetches recent pushes to main via GitHub `repos/{owner}/{repo}/commits?sha=main&per_page=5`. Instead of showing generic "recent pushes" (which aren't problems), specifically look for: (a) Friday deploys in the last 7 days, (b) pushes by the same author in rapid succession. These are the actual risks. Empty-scan state: "No risky deploy patterns found — we'll watch for Friday pushes and rapid-fire deploys."

**Error handling per pack** (matching PR Health's ScanReveal error taxonomy):
- 401/403 → "Token expired or insufficient permissions. Please reconnect [provider]."
- 404 → "Repository/project not found. Please check the name."
- 429 → "[Provider] rate limit reached. Try again in a few minutes."
- Timeout (10s) → "Taking longer than expected. [Provider] may be slow — try again."
- Generic → Display error message with retry button

**Response shape**:
```typescript
interface PackScanResult {
  packId: string;
  findings: PackFinding[];
  summary: string; // "Found 3 issues" or "All clear"
}

interface PackFinding {
  type: string;
  severity: 'ok' | 'warning' | 'critical';
  title: string;
  detail: string;
  url?: string;
}
```

#### 5. Replace General Onboarding Page
**File**: `apps/web/src/app/(dashboard)/onboarding/page.tsx` (rewrite)
**Changes**: Replace the 3-step wizard with the problem-picker as the entry point

**New flow**:
1. First render: Show `ProblemPicker` component
2. On pack selection: Show `PackOnboarding` component with the selected packId
3. On "Custom Rule" selection: Show the existing template-based flow (moved to a child component)

**State**:
- `selectedPack: string | null` — null shows picker, string shows pack onboarding
- Back button returns to picker

#### 6. Preserve Custom Rule Flow
**File**: `apps/web/src/components/onboarding/custom-rule-onboarding.tsx` (new)
**Changes**: Extract the existing 3-step flow (connect → template → test) from the current `onboarding/page.tsx` into a standalone component. No logic changes — just extraction.

#### 7. Update Onboarding Redirect Logic
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx` (modify)
**Changes**: If user has 0 rules and 0 activated packs, redirect to `/onboarding` (which now shows the problem-picker). Currently the dashboard shows empty stat cards — instead, detect empty state and redirect.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **ProblemPicker**: Renders all categories from registry, shows checkmarks for activated packs, "Custom Rule" card always present
- **PackOnboarding**: Skips integration step if already connected, shows correct config step per pack
- **PackScanReveal**: Renders progress animation, displays findings on scan completion, handles errors

#### Integration Tests
- `POST /api/packs/cost-guard/scan` returns findings when Vercel is connected
- `POST /api/packs/deploy-safety/scan` returns recent deploy activity
- Full onboarding flow: select PR Health → connect GitHub → pick repo → scan → activate → verify rules created

### Success Criteria

#### Automated Verification
- [x] All component tests pass
- [x] All API integration tests pass
- [x] TypeScript compiles cleanly — `turbo build` passes all 4 packages
- [x] Lint passes

#### Manual Verification
- [ ] New user lands on problem-picker (not old wizard)
- [ ] Selecting "PR Quality" → shows PR Health onboarding flow
- [ ] Selecting "Cost Alerts" → shows Cost Guard onboarding with threshold config
- [ ] Selecting "Custom Rule" → shows the original template-based flow
- [ ] Integration connection step is inline (no redirect to /integrations)
- [ ] Scan reveal shows animated findings for each pack type
- [ ] Pack activation creates rules and redirects to dashboard
- [ ] Already-activated packs show checkmark on problem-picker
- [ ] Back button returns to problem-picker from any pack flow
- [ ] Free plan limit shown before activation if user is near limit

---

## Phase 3: Dashboard Redesign

### Overview
Replace the analytics-focused dashboard with a protection-first design: Protection Score hero, protection zones grouped by category, recent activity feed, and suggested protections. The existing analytics are preserved but moved to a secondary view.

### Implementation

#### 1. Protection Score Component
**File**: `apps/web/src/components/dashboard/protection-score.tsx` (new)
**Changes**: Hero component showing the global protection score

**Design**:
- Reuses `HealthScoreGauge` at `size="lg"` (120px) — already handles 0-100 with color coding
- Below the gauge: per-category breakdown as inline badges ("PR Quality: 92 · Cost: 100 · Deploys: --")
- Below badges: suggestion CTA if score < 100 ("2 suggestions to reach 95 → See how")
- Animated number counter on mount (reuse pattern from `SavingsBanner.useAnimatedCounter`)
- Framer Motion entry animation with spring

**Data source**: `GET /api/analytics/dashboard-summary` → `protectionScore` field

#### 2. Protection Zone Card Component
**File**: `apps/web/src/components/dashboard/protection-zone.tsx` (new)
**Changes**: Collapsible card representing one protection category

**Design** (inspired by Vercel project cards):
```
┌─ PR Quality ────────────────────────── 🟢 Healthy ──┐
│                                                      │
│  3 rules active  ·  12 PRs monitored  ·  0 alerts  │
│  Last check: 2m ago                                  │
│                                                      │
│  Recent: Stale PR reminder sent to @dave (1h ago)    │
│                                                      │
│  [Manage →]                    [Settings ⚙]         │
└──────────────────────────────────────────────────────┘
```

**Behavior**:
- Health badge: `healthy` (green), `attention` (yellow), `critical` (red), `inactive` (gray)
- Collapsed by default, expandable to show individual rule toggles
- "Manage" links to pack-specific dashboard (e.g., `/dashboard/pr-health`)
- "Settings" links to pack settings page
- Inactive zones show "Activate →" button instead of metrics
- Animated entry with stagger

**Data source**: `GET /api/analytics/dashboard-summary` → `zones[]`

#### 3. Suggested Protections Component
**File**: `apps/web/src/components/dashboard/suggested-protections.tsx` (new)
**Changes**: Evidence-based pack suggestions

**Design**:
```
┌─ Suggested ──────────────────────────────────────────┐
│  Based on your connected integrations:               │
│                                                      │
│  💡 "You have Vercel connected but no cost alerts.   │
│      Set a budget threshold so surprises don't       │
│      become problems."                               │
│      [Enable Cost Guard →]                           │
└──────────────────────────────────────────────────────┘
```

**Behavior**:
- Only shows packs not yet activated where required integrations are connected
- Each suggestion has: evidence line (based on connected integrations), benefit-focused copy (NO fabricated social proof stats — this is a beta product), one-click CTA
- CTA navigates to pack onboarding flow
- Dismissible (stores dismissed suggestions in localStorage)
- Hidden when all packs are activated

**Data source**: `GET /api/analytics/dashboard-summary` → `suggestedPacks[]`

#### 4. Recent Activity Component
**File**: `apps/web/src/components/dashboard/recent-activity.tsx` (new)
**Changes**: Last 10 rule executions in a compact feed

**Design**:
- Each entry: icon (check/warning/x) + rule name + result summary + relative timestamp
- Clickable → navigates to execution detail in logs
- Empty state: "No activity yet — your rules are watching. We'll show results here as events happen."
- Compact single-line entries, newest first

**Data source**: Existing `GET /api/executions?pageSize=10` endpoint

#### 5. Empty Dashboard State
**File**: `apps/web/src/components/dashboard/empty-dashboard.tsx` (new)
**Changes**: Shown when user has 0 rules / 0 activated packs

**Design**:
```
┌────────────────────────────────────────────────────────────────┐
│                                                                │
│  "Nothing's watching your code yet"                            │
│                                                                │
│  ┌────────────────────────────────────┐                        │
│  │  PR Health  ✦ Most Popular         │                        │
│  │  5 rules that catch stale PRs,     │                        │
│  │  missing tests, and risky merges.  │                        │
│  │                                    │                        │
│  │  [Protect my repo →]              │                        │
│  └────────────────────────────────────┘                        │
│                                                                │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐         │
│  │ Cost Guard   │  │ Deploy Watch │  │ Custom Rule  │         │
│  │ 2 rules      │  │ 2 rules      │  │ Build yours  │         │
│  └──────────────┘  └──────────────┘  └──────────────┘         │
│                                                                │
│  Or create a custom rule →                                     │
└────────────────────────────────────────────────────────────────┘
```

- Hero card for most popular pack (PR Health)
- Secondary cards for other packs
- All cards link to the onboarding problem-picker
- Premium animation (shield icon with pulse, staggered card entry)

#### 6. Redesign Dashboard Page
**File**: `apps/web/src/app/(dashboard)/dashboard/page.tsx` (rewrite)
**Changes**: Conditional rendering based on user state

**Logic**:
```
if (noRules && noPacks) → show EmptyDashboard
else → show:
  1. ProtectionScore (hero, top)
  2. ProtectionZone cards (one per category, middle)
  3. RecentActivity feed (below zones)
  4. SuggestedProtections (bottom, if any)
```

**Preserve analytics access**: Add a "View analytics →" text link in the header that navigates to `/dashboard/analytics` (new route, contains the existing stat cards + chart + usage bars — no code changes, just relocated).

#### 7. Analytics Sub-page
**File**: `apps/web/src/app/(dashboard)/dashboard/analytics/page.tsx` (new)
**Changes**: Move existing dashboard content (stat cards, execution chart, usage bars, savings banner) to a dedicated analytics page. Exact same component tree, just at a new route.

#### 8. Sidebar Reorganization
**File**: `apps/web/src/components/dashboard/sidebar.tsx` (modify)
**Changes**: New navigation structure

```
Home               → /dashboard          (new problem-first dashboard)
─── Protection ───
PR Health          → /dashboard/pr-health (existing)
Cost Guard         → /dashboard/cost-guard (new, Phase 4)
Deploy Safety      → /dashboard/deploy-safety (new, Phase 4)
─── Tools ────────
All Rules          → /rules              (existing, renamed from "Rules")
Activity           → /logs               (existing, renamed from "Logs")
Analytics          → /dashboard/analytics (new, relocated)
─── Settings ─────
Integrations       → /integrations       (existing)
Settings           → /settings           (existing)
```

**Behavior**:
- Protection packs that are not activated show in dimmed text with "Set up →" suffix
- Section dividers: use `text-2xs font-medium text-content-tertiary uppercase tracking-wider px-3 pt-6 pb-1.5` (matches existing label patterns)
- Active state uses existing `layoutId="sidebar-active"` animation
- **Fix active state matching**: The current `pathname.startsWith(item.href + '/')` logic will make `/dashboard` match `/dashboard/pr-health`. Fix by using exact match for the Home item (`pathname === '/dashboard'`) and prefix match for sub-routes. Alternatively, sort nav items longest-first and use first match.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **ProtectionScore**: Renders gauge with correct score, shows category breakdown, shows suggestion CTA when score < 100
- **ProtectionZone**: Renders correct health badge color, shows "Activate" for inactive zones, links to correct pack dashboard
- **SuggestedProtections**: Shows suggestions for unactivated packs with connected integrations, hides when all activated, dismiss persists in localStorage
- **RecentActivity**: Renders execution entries, handles empty state, links to execution detail
- **EmptyDashboard**: Shows hero pack card, links to onboarding
- **Dashboard page**: Shows EmptyDashboard when no rules, shows full dashboard when rules exist

#### Integration Tests
- Dashboard page loads and fetches summary data
- Protection zones reflect actual pack activation status
- Sidebar navigation works for all new routes

### Success Criteria

#### Automated Verification
- [x] All component tests pass
- [x] TypeScript compiles cleanly — `turbo build` passes all 4 packages
- [x] Lint passes

#### Manual Verification
- [ ] New user sees EmptyDashboard with pack suggestions
- [ ] After activating PR Health: dashboard shows Protection Score of ~33, one active zone, two inactive zones
- [ ] Protection zones show correct health status (healthy/attention/critical)
- [ ] Recent activity shows last 10 executions
- [ ] Suggested protections appear for connected-but-not-activated packs
- [ ] "View analytics" link navigates to full analytics page
- [ ] Sidebar shows new structure with section dividers
- [ ] Inactive packs in sidebar show "Set up →" suffix
- [ ] All existing analytics functionality preserved at /dashboard/analytics

---

## Phase 4: Pack Dashboard Pages + Intelligence Layer

### Overview
Create dedicated dashboard pages for Cost Guard and Deploy Safety (matching PR Health's existing page pattern), and add heuristic suggestions to the main dashboard. This phase completes the full problem-first experience.

### Implementation

#### 1. Cost Guard Dashboard
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/page.tsx` (new)
**Changes**: Dashboard for cost monitoring — mirrors PR Health dashboard structure

**Design**:
- Discovery mode (not activated): Value prop + PackPreview + CTA to onboarding
- Active mode: Current spend metrics + threshold status + alert history
- Stat cards: Monthly spend, threshold %, alerts this month, estimated monthly total
- Alert section: Recent cost threshold breaches
- Settings link to threshold configuration

#### 2. Deploy Safety Dashboard
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx` (new)
**Changes**: Dashboard for deploy monitoring

**Design**:
- Discovery mode: Value prop + PackPreview + CTA
- Active mode: Recent deploys timeline + Friday deploy warnings + notification history
- Stat cards: Deploys this week, Friday deploys caught, team notified count
- Activity feed: Deploy timeline with who pushed what

#### 3. Cost Guard Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/cost-guard/settings/page.tsx` (new)
**Changes**: Threshold configuration for cost rules. Reuses `RuleConfigCard` and `ThresholdSlider` from PR Health.

#### 4. Deploy Safety Settings
**File**: `apps/web/src/app/(dashboard)/dashboard/deploy-safety/settings/page.tsx` (new)
**Changes**: Configuration for deploy rules (repo selection, notification channel).

#### 5. Plan Limit Awareness
**File**: `apps/web/src/components/onboarding/plan-limit-banner.tsx` (new)
**Changes**: Shows integration usage and optional rule availability before pack activation

**Design**:
```
┌──────────────────────────────────────────────────────┐
│  Free plan: 2 of 2 integrations connected            │
│  Supabase monitoring is available if you upgrade.    │
│  [Activate with Vercel only] or [Upgrade →]          │
└──────────────────────────────────────────────────────┘
```

**Behavior**:
- Shown in PackOnboarding step 4 when the pack has optional rules that cannot be activated due to integration limits
- Pack rules themselves bypass the 5-rule limit (by design), so rule count is NOT shown as a constraint
- Focus on integration limits: if optional integrations can't be connected, show which bonus rules are skipped
- Always allow activation of required rules — never block pack activation for missing optional integrations
- Fetches usage from existing `GET /api/analytics/dashboard` → `usage` field

#### 6. "Proof of Life" Post-Activation
**File**: `apps/web/src/components/onboarding/activation-success.tsx` (new)
**Changes**: Shown after successful pack activation

**Design**:
- Animated shield icon with pulse
- Protection Score change: "33 → 66" with animated counter
- Pack-specific findings summary from the scan step
- "Your [pack] is now watching. Here's what we found:" + finding list
- CTA: "Go to [Pack] Dashboard" + secondary "Back to Home"

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Cost Guard Dashboard**: Renders discovery mode when not activated, renders metrics when activated
- **Deploy Safety Dashboard**: Same dual-mode testing
- **PlanLimitBanner**: Shows correct usage, disables activation when limit exceeded, shows upgrade link
- **ActivationSuccess**: Shows score change animation, displays findings

#### Integration Tests
- Cost Guard and Deploy Safety pages load correctly
- Settings pages save threshold changes via API
- Full activation flow: problem-picker → pack onboarding → scan → activate → redirect to pack dashboard

### Success Criteria

#### Automated Verification
- [x] All component tests pass
- [x] TypeScript compiles cleanly — `turbo build` passes all 4 packages
- [x] Lint passes

#### Manual Verification
- [ ] Cost Guard dashboard shows discovery mode before activation, active mode after
- [ ] Deploy Safety dashboard same dual-mode behavior
- [ ] Settings pages allow threshold adjustment with save/reset
- [ ] Plan limit banner shows integration availability and which optional rules are skipped
- [ ] Pack activation always succeeds for required rules even when optional integrations are unavailable
- [ ] Post-activation success screen shows score change and findings
- [ ] Navigation from sidebar to all pack dashboards works
- [ ] Full journey: new user → problem-picker → activate 2 packs → dashboard shows 2 active zones + protection score of ~66

---

## Testing Strategy

Tests are integrated into each phase above using TDD. Summary:

| Phase | Unit Tests | Integration Tests | Focus |
|-------|-----------|------------------|-------|
| 1 | Pack registry, protection score calc, suggested packs logic | Pack CRUD endpoints, dashboard summary, plan limits | Backend correctness |
| 2 | ProblemPicker, PackOnboarding, PackScanReveal components | Pack scan endpoints, full onboarding flow | Onboarding UX |
| 3 | All new dashboard components, conditional rendering | Dashboard data loading, sidebar navigation | Dashboard UX |
| 4 | Pack dashboard pages, plan limit banner | Settings save, full activation journey | End-to-end journey |

## UX Specifications

### Motion & Animation Standards

All new components must follow existing motion patterns from `components/ui/motion.tsx`:

| Component | Entry Animation | Interactive Feedback |
|-----------|----------------|---------------------|
| ProblemPicker cards | `StaggerList` + `StaggerItem` with 60ms stagger | `hover:scale-[1.02]` with `transition: { type: 'spring', stiffness: 300, damping: 25 }` |
| ProtectionScore gauge | Reuse `HealthScoreGauge` animation (800ms easeOutCubic) | N/A (display only) |
| ProtectionZone cards | `StaggerList` + `StaggerItem` with 60ms stagger | `hover:border-edge-secondary hover:bg-surface-secondary/50` (expand on click) |
| RecentActivity entries | New items enter with `initial={{ opacity: 0, height: 0 }}` → `animate={{ opacity: 1, height: 'auto' }}` | Click highlights row briefly |
| SuggestedProtections | Fade in with 200ms delay after zones load | CTA button uses existing Button hover pattern |
| EmptyDashboard | Shield icon pulse animation, then staggered card entry | Card hover scale matching ProblemPicker |

### Loading States (Skeleton Definitions)

Every component that fetches data must show a skeleton matching its rendered shape:

- **ProtectionScore**: Circular skeleton (120px diameter) + 3 horizontal badge skeletons (60px x 16px) beneath
- **ProtectionZone card**: Card skeleton with header bar (full width x 20px) + 2 metric placeholders (80px x 14px)
- **RecentActivity**: 5 rows of `skeleton-circle(24px) + skeleton-line(200px) + skeleton-line(60px)`
- **SuggestedProtections**: Single card skeleton (full width x 80px) with text block + button placeholder
- **ProblemPicker**: 3 card skeletons (matching card dimensions) while `GET /api/packs` is in flight

Pattern: Use existing `<Skeleton className="h-[size] w-[size]" />` component.

### First-Activation Celebration

When a user activates their first pack and the dashboard transitions from EmptyDashboard to the full view:

1. EmptyDashboard fades out (200ms ease-out)
2. ProtectionScore enters from center with scale-up spring (`type: 'spring', stiffness: 200, damping: 20`)
3. First ProtectionZone card slides up + fades in (300ms, 150ms delay after gauge)
4. A one-time shield pulse glow animation plays on the Protection Score (`box-shadow` animation, 2s)
5. Store `hasSeenFirstActivation` in localStorage — only plays once per user

### Toast Notification System

Add `sonner` package for toast notifications (dark theme, matches existing aesthetic):

- Pack activated successfully → success toast with pack name
- Pack scan failed → error toast with retry action
- Settings saved → success toast
- Integration disconnected while pack is active → warning toast with reconnect link

### Accessibility Requirements

- **ProtectionScore gauge**: Add `role="meter"` with `aria-valuenow`, `aria-valuemin="0"`, `aria-valuemax="100"`, `aria-label="Protection Score: {score} out of 100"`
- **RecentActivity feed**: Wrap in `aria-live="polite"` region so screen readers announce new items
- **ProtectionZone expand/collapse**: Use `aria-expanded` on the toggle, `Enter`/`Space` to toggle
- **ProblemPicker cards**: Keyboard navigable with arrow keys, `Enter` to select
- **All animated counters**: Respect `prefers-reduced-motion` (use `useAnimatedCounter` hook from `savings-banner.tsx` which already handles this)
- **Health status badges**: Use icon + text (not color alone) for color-blind users

### Integration Health in Dashboard Zones

When an integration token expires or becomes unhealthy:
- The zone's `healthStatus` degrades from `healthy` to `attention` after 1 failed check cycle
- Zone card shows: "Connection issue — reconnect [provider]" with a direct link to `/integrations`
- This is powered by existing `IntegrationsService.checkHealth()` — the dashboard summary endpoint should call it per active pack and factor it into zone health

### Proactive Failure Alerting

The dashboard-only approach to token expiration is insufficient — users who don't check the dashboard daily won't know their "safety net" is silently broken. Add a lightweight proactive alert:

**Implementation** (in Phase 1, as part of the executor service):
- After a rule execution fails with a 401/403 error from the integration provider, increment a `consecutiveAuthFailures` counter on the rule (stored in `rules.lastStatus` metadata or a new `failureStreak` field)
- When `consecutiveAuthFailures >= 2` for any rule in a pack: send one email to the org owner: "Your [Pack Name] rules have stopped working because [Provider] credentials expired. Reconnect in Settings to resume protection."
- Rate-limit: max 1 failure-alert email per pack per 24 hours (prevent spam)
- Reset the counter when the integration is reconnected and a subsequent execution succeeds
- This is a backend-only change — no new UI required beyond the existing email provider

## Performance Considerations

- **Dashboard summary endpoint**: Single API call replaces what would otherwise be 3-4 separate requests (packs status, recent executions, suggestions). Keep response time under 200ms.
- **Pack scan endpoints**: Scans hit external APIs (GitHub, Vercel, Supabase). Add 10-second timeout per provider call. Show "taking longer than expected" message after 5s (existing pattern in ScanReveal).
- **Protection Score**: Computed server-side on each dashboard load. If this becomes expensive, cache in Redis with 60-second TTL.
- **Sidebar**: Pack activation status is fetched once on layout mount and cached in React context. No per-navigation re-fetch.

## Migration Notes

- **Existing PR Health users**: No migration needed. PR Health pack continues to work via its existing endpoints. The new generic `/api/packs` endpoints are additive.
- **PR Health onboarding page** (`/pr-health/onboarding`): Add a redirect to `/onboarding` with `?pack=pr-health` query param so the problem-picker auto-selects PR Health. Users with bookmarks or direct links are seamlessly routed to the new flow.
- **Custom Rule card**: Render as a text link below the pack grid ("Or build a custom rule →") rather than a fourth card competing for attention. This avoids visual parity with packs and clearly signals it's an escape hatch for advanced users.
- **Existing onboarding state**: Users who were mid-onboarding on the old flow will see the new problem-picker. No state to migrate since onboarding doesn't persist progress.
- **Dashboard bookmarks**: `/dashboard` URL is preserved. Users who bookmarked it will see the new protection-first dashboard. Old analytics content is at `/dashboard/analytics`.
- **API backward compatibility**: All existing PR Health endpoints (`/api/pr-health/*`) remain functional. The new `/api/packs/*` endpoints are additions, not replacements.

## References

- Original ticket: GitHub issue #21
- Business review: `.context/issue-21-business-review.md`
- UX review: `.context/issue-21-ux-review.md`
- Consumer review: `.context/issue-21-consumer-review.md`
- PR Health pack (pattern to follow): `packages/shared/src/constants/pr-health-pack.ts`
- Pack activation logic: `apps/api/src/modules/rules/rules.service.ts:299-366`
- Health Score Gauge: `apps/web/src/components/pr-health/health-score-gauge.tsx`
- Scan Reveal: `apps/web/src/components/pr-health/scan-reveal.tsx`
- Current onboarding: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
- Current dashboard: `apps/web/src/app/(dashboard)/dashboard/page.tsx`
- Current sidebar: `apps/web/src/components/dashboard/sidebar.tsx`
- Plan limits: `packages/shared/src/constants/limits.ts`
