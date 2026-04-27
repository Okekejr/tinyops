## AI Context Summary

- **Purpose**: Implement PR Health wedge feature — pre-built rule pack, retroactive scan, dedicated dashboard, and notification system to onboard teams in 30 seconds
- **Use When**: Building any PR Health Pack component, modifying onboarding, or extending the rules engine for pack/bundle support
- **Key Components**: PR Health Pack (rule bundle), GitHub provider extensions, retroactive scan API, health score dashboard, notification bell, rule configuration UI, expansion/upsell prompts
- **Critical Dependencies**: GitHub integration (PAT auth), existing rules engine (RulesService.createBatch), BullMQ scheduler, Drizzle ORM, Framer Motion, Recharts
- **Common Patterns**: Provider pattern (BaseProvider), YAML rule parsing, BullMQ job queues, Framer Motion stagger animations, shadcn-style components
- **Related Files**: `apps/api/src/modules/rules/rules.service.ts`, `apps/api/src/modules/integrations/providers/github.provider.ts`, `apps/web/src/app/(dashboard)/onboarding/page.tsx`, `apps/web/src/lib/templates.ts`, `.context/business-review-pr-health.md`, `.context/consumer-review-pr-health.md`, `.context/ux-review-pr-health.md`

# PR Health Wedge — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, 3, and 4

## Overview

Build TinyOps's wedge feature: a **PR Health Pack** that monitors pull request hygiene (stale PRs, oversized PRs, missing tests) out of the box. The goal is GitHub connected → 5 rules deployed → first scan results visible in under 60 seconds.

This plan incorporates findings from three independent reviews:
- **Business review**: Ship 3 working rules now, defer Review SLA + Friday Merge as "coming soon." Make pack a system pack outside the 5-rule free quota.
- **Consumer review**: Replace PAT detour with streamlined flow, run retroactive scan for instant value, default to digest notifications, add snooze/dismiss capabilities.
- **UX review**: 4-screen onboarding with "Scan Reveal" animation, purpose-built PR Health dashboard with health score gauge, collapsible rule config with sliders, multi-channel notifications.

## Current State Analysis

### What Exists

| Capability | Status | Reference |
|---|---|---|
| Rule YAML parsing + validation | Working | `apps/api/src/modules/rules/rule-parser.service.ts` |
| Batch rule creation | Working | `apps/api/src/modules/rules/rules.service.ts:55-81` |
| `pr-without-tests` template | Working | `apps/web/src/lib/templates.ts:32-50` |
| GitHub provider (PAT auth) | Working | `apps/api/src/modules/integrations/providers/github.provider.ts` |
| GitHub webhook ingestion | Working | `apps/api/src/workers/webhook-processor.worker.ts` |
| Onboarding wizard (3-step) | Working | `apps/web/src/app/(dashboard)/onboarding/page.tsx` |
| Sidebar navigation | Working | `apps/web/src/components/dashboard/sidebar.tsx:18-24` |
| Dashboard analytics | Working | `apps/web/src/app/(dashboard)/dashboard/page.tsx` |
| Condition operators | Working | `apps/api/src/modules/engine/condition.service.ts` (11 operators) |
| Execution tracking | Working | `apps/api/src/modules/executions/executions.service.ts` |

### What's Missing

| Gap | Severity | Notes |
|---|---|---|
| No "pack" / bundle abstraction | Blocker | Rules created individually, no grouping concept |
| No retroactive PR scan | Blocker | No value until a webhook event fires |
| Missing GitHub checks: `pr.age`, `pr.lines_changed` | Blocker | Only `pr.files`, `pr.labels`, `pr.review_status` exist |
| No health score computation | High | Dashboard shows execution metrics, not PR health |
| No in-app notification system | High | Actions fire to external services only |
| No snooze/dismiss for alerts | Medium | No alert management state |
| No time-of-day conditions | Medium | Needed for Friday merge warning |
| No review SLA polling | Medium | Engine can't express "open >24h AND no reviews" |

### Key Discoveries
- `createBatch` in RulesService (line 55) already supports multi-rule YAML — we can extend this for pack activation
- GitHub provider's `fetchData` (line 100) uses raw `httpGet`/`httpPost` from `BaseProvider` — **not Octokit** (no Octokit dependency exists). New checks must follow the same `this.httpGet(url, headers)` pattern
- The condition `none_match` operator with glob `*.test.*` is how `pr-without-tests` works — proven pattern
- Plan limits at `packages/shared/src/constants/limits.ts` — free tier allows 5 rules, exactly matching the pack size (pack must be exempt)
- Onboarding already has AnimatePresence step transitions — PR Health onboarding can reuse this pattern
- The `StatCard` component and `StaggerList` animation are reusable for the health dashboard
- `pr.files`, `pr.labels`, `pr.review_status` are marked `WEBHOOK_ONLY` in `rule-validator.service.ts:4` — the scan service calls these directly via `integrationsService.fetchData()` which bypasses the validator (validator only applies at rule creation)
- Provider context type is `{ repo?: string; channel?: string }` — must be extended to include `prNumber` for per-PR checks
- All services use `getDb()` from `@tinyops/db`, not dependency injection — no `DrizzleService` exists
- All controllers use `@Req() req: AuthenticatedRequest` with `req.user.orgId` — no `@Org()` decorator exists
- `api-client.ts` exports a plain object with arrow functions, not a class — new methods must match this pattern
- Rule schema enforces string interval format (`/^\d+[mhd]$/`) — raw millisecond numbers are rejected
- Existing `repo.open_prs` check is broken (fetches `per_page=1`, returns 0 or 1) — do not rely on it; use new `repo.pull_requests` check instead

## What We're NOT Doing

- **GitHub App / OAuth flow** — Staying with PAT for now (smaller scope). GitHub App is a separate initiative.
- **Review SLA rule (live)** — Engine lacks time-window polling. Ships as "coming soon" badge.
- **Friday merge warning (live)** — Needs time-of-day condition operator. Ships as "coming soon" badge.
- **AI suggestions** — Future (month 4+). Not part of wedge.
- **Self-healing / auto-remediation** — Not part of wedge.
- **Enforcement mode** (block merges) — Separate feature (month 3+).
- **Billing integration / Stripe changes** — Pack is free. No pricing work needed.
- **Full team management** — Single-user focus for wedge. Team invite prompt is frontend-only (Phase 5).

## Implementation Approach

**5 phases, shipped incrementally.** Each phase produces a working, testable feature.

```
Phase 1: Foundation (Backend)     — Pack model, GitHub provider extensions, scan API, findings table, error handling
Phase 2: Onboarding (Frontend)    — 4-screen PR Health activation flow with Scan Reveal
Phase 3: Dashboard (Frontend)     — PR Health dashboard with health score, alerts, trends
Phase 4: Notifications + Config   — In-app bell, Slack alerts, digest mode, rule configuration UI
Phase 5: Expansion + Growth       — Email digest, PLG upsell prompts, team expansion, deactivation
```

**Key architectural decision**: The PR Health Pack is a **system pack** — it does NOT count against the user's 5-rule free quota. Pack rules are tagged with `packId: 'pr-health'` in the database and excluded from quota counting.

---

## Phase 1: Foundation — Pack Model, GitHub Extensions, Scan API, Alert Deduplication

### Overview
Extend the backend to support rule packs, add missing GitHub provider checks, build a retroactive scan endpoint with error isolation, and create a findings table for alert deduplication. This phase fixes all code-level blockers identified in reviews.

### Implementation

#### 1. Add `packId` Column to Rules Schema + Findings Table
**File**: `packages/db/src/schema/rules.ts`
**Changes**: Add nullable `packId` column to identify pack-managed rules

```typescript
// Add after webhookSecret column (~line 33)
packId: varchar('pack_id', { length: 64 }),
```

Also add to the index list:
```typescript
packIdIdx: index('rules_pack_id_idx').on(rules.packId),
```

**File**: `packages/db/src/schema/findings.ts` (NEW)
**Changes**: Create findings table for alert deduplication and state tracking

```typescript
export const findings = pgTable('findings', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  repo: varchar('repo', { length: 255 }).notNull(),
  prNumber: integer('pr_number').notNull(),
  prTitle: varchar('pr_title', { length: 500 }),
  author: varchar('author', { length: 100 }),
  rule: varchar('rule', { length: 64 }).notNull(), // stale_pr, oversized_pr, missing_tests
  severity: varchar('severity', { length: 20 }).notNull(), // warning, ok
  detail: text('detail'),
  value: integer('value'),
  url: varchar('url', { length: 1000 }),
  status: varchar('status', { length: 20 }).notNull().default('active'), // active, snoozed, dismissed, resolved
  snoozedUntil: timestamp('snoozed_until'),
  firstDetectedAt: timestamp('first_detected_at').notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at').notNull().defaultNow(),
  lastAlertedAt: timestamp('last_alerted_at'),
  resolvedAt: timestamp('resolved_at'),
}, (table) => ({
  orgRepoIdx: index('findings_org_repo_idx').on(table.orgId, table.repo),
  orgStatusIdx: index('findings_org_status_idx').on(table.orgId, table.status),
  uniqueFinding: uniqueIndex('findings_unique_idx').on(table.orgId, table.repo, table.prNumber, table.rule),
}));
```

Generate migration:
```bash
cd packages/db && pnpm drizzle-kit generate
```

#### 2. Exempt Pack Rules from Quota Counting
**File**: `apps/api/src/modules/rules/rules.service.ts`
**Changes**: Modify `countByOrg` to exclude pack rules, add pack-aware creation with validation

```typescript
// Modify countByOrg (~line 231) to exclude pack rules
async countByOrg(orgId: string): Promise<number> {
  const db = getDb();
  const result = await db
    .select({ count: sql<number>`count(*)` })
    .from(rules)
    .where(and(eq(rules.orgId, orgId), isNull(rules.packId)));
  return result[0].count;
}
```

Add new methods for pack activation and deactivation:
```typescript
async activatePack(orgId: string, packId: string, rulesYaml: string[], orgPlan: string): Promise<Rule[]> {
  const db = getDb();
  const existing = await db
    .select()
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

  if (existing.length > 0) {
    throw new HttpException('Pack already activated', 409);
  }

  const created: Rule[] = [];
  for (const yaml of rulesYaml) {
    const parsed = this.parser.parseOne(yaml);
    this.validator.validate(parsed, orgPlan);

    const [rule] = await db.insert(rules).values({
      orgId,
      name: parsed.name,
      description: parsed.description ?? null,
      yamlSource: yaml,
      parsedRule: parsed,
      enabled: true,
      triggerType: parsed.trigger.type,
      triggerConfig: parsed.trigger,
      conditionConfig: parsed.condition ?? null,
      actionConfig: parsed.action,
      webhookSecret: parsed.trigger.type === 'webhook' ? randomBytes(32).toString('hex') : null,
      packId,
    }).returning();
    created.push(rule);

    if (parsed.trigger.type !== 'webhook') {
      this.scheduler.registerRule({ id: rule.id, trigger: parsed.trigger });
    }
  }
  return created;
}

async deactivatePack(orgId: string, packId: string): Promise<{ deleted: number }> {
  const db = getDb();
  const packRules = await db
    .select()
    .from(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

  for (const rule of packRules) {
    if (rule.triggerType !== 'webhook') {
      this.scheduler.removeRuleJob({ id: rule.id, trigger: rule.triggerConfig });
    }
  }

  const result = await db.delete(rules)
    .where(and(eq(rules.orgId, orgId), eq(rules.packId, packId)));

  return { deleted: packRules.length };
}
```

**Key fixes applied**:
- Uses `getDb()` instead of injected `DrizzleService` (matches codebase pattern)
- Does NOT pass `id: randomUUID()` — relies on schema's `defaultRandom()`
- Calls `this.validator.validate(parsed, orgPlan)` — catches invalid YAML before DB insert
- Passes `{ id: rule.id, trigger: parsed.trigger }` to scheduler — correct interface shape
- Uses `HttpException` instead of `ConflictException` — consistent with codebase
- Includes `deactivatePack` for clean removal

#### 3. Define PR Health Pack Templates
**File**: `packages/shared/src/constants/pr-health-pack.ts` (NEW)
**Changes**: Define the 5 rule templates for the PR Health Pack

```typescript
export const PR_HEALTH_PACK_ID = 'pr-health';

export const PR_HEALTH_RULES = {
  stalePr: {
    name: 'Stale PR Detection',
    description: 'Alert when a PR has no activity for more than 7 days',
    status: 'live' as const,
    defaultThreshold: 7,
    unit: 'days',
    yaml: (repo: string) => `
name: Stale PR Detection
trigger:
  type: poll
  interval: "1h"
condition:
  provider: github
  check: pr.age
  operator: gt
  value: 7
  repo: "${repo}"
action:
  provider: github
  method: pr_comment
  params:
    body: "⚠️ This PR has been open for {{condition.result}} days with no activity. Consider reviewing or closing it."
  repo: "${repo}"
`,
  },
  oversizedPr: {
    name: 'Oversized PR Warning',
    description: 'Alert when a PR exceeds 500 lines changed',
    status: 'live' as const,
    defaultThreshold: 500,
    unit: 'lines',
    yaml: (repo: string) => `
name: Oversized PR Warning
trigger:
  type: webhook
  event: pull_request.opened
condition:
  provider: github
  check: pr.lines_changed
  operator: gt
  value: 500
  repo: "${repo}"
action:
  provider: github
  method: pr_comment
  params:
    body: "⚠️ This PR has {{condition.result}} lines changed. Consider splitting into smaller PRs for easier review."
  repo: "${repo}"
`,
  },
  missingTests: {
    name: 'Missing Tests Alert',
    description: 'Alert when a PR has no test file changes',
    status: 'live' as const,
    defaultThreshold: null,
    unit: null,
    yaml: (repo: string) => `
name: Missing Tests Alert
trigger:
  type: webhook
  event: pull_request.opened
condition:
  provider: github
  check: pr.files
  operator: none_match
  value: "*.test.*"
  repo: "${repo}"
action:
  provider: github
  method: pr_comment
  params:
    body: "⚠️ This PR doesn't include any test files. Consider adding tests for your changes."
  repo: "${repo}"
`,
  },
  reviewSla: {
    name: 'Review SLA Monitor',
    description: 'Alert when a PR awaits review for more than 24 hours',
    status: 'coming_soon' as const,
    defaultThreshold: 24,
    unit: 'hours',
    yaml: (_repo: string) => '',
  },
  riskyMerge: {
    name: 'Risky Merge Guard',
    description: 'Warn on merges after Friday 4pm',
    status: 'coming_soon' as const,
    defaultThreshold: null,
    unit: null,
    yaml: (_repo: string) => '',
  },
};

export type PrHealthRuleKey = keyof typeof PR_HEALTH_RULES;
```

**Key fix applied**: Stale PR interval changed from `3600000` (raw number) to `"1h"` (valid string format matching schema regex `/^\d+[mhd]$/`).

#### 4. Extend GitHub Provider — Add `pr.age`, `pr.lines_changed`, `repo.pull_requests`
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: Add new checks using the `httpGet` pattern (NOT Octokit — no Octokit dependency exists)

**First**, extend the provider context type in both base provider AND integrations service:
**File**: `apps/api/src/modules/integrations/base.provider.ts`
```typescript
// Update context type (~line 8) to support per-PR fetching
export type ProviderContext = { repo?: string; channel?: string; prNumber?: number };
```

**File**: `apps/api/src/modules/integrations/integrations.service.ts`
```typescript
// Update fetchData signature (~line 146) to use the shared ProviderContext type
async fetchData(orgId: string, provider: string, check: string, context?: ProviderContext) {
```
Import `ProviderContext` from `base.provider.ts`. This ensures `prNumber` is passed through to the provider (without this, the service layer silently drops the field).

Update the available checks list (~line 7):
```typescript
private readonly checks = [
  { name: 'pr.files', type: 'array', description: 'Files changed in PR' },
  { name: 'pr.labels', type: 'array', description: 'Labels on PR' },
  { name: 'pr.review_status', type: 'string', description: 'Review approval status' },
  { name: 'pr.age', type: 'number', description: 'Days since PR was opened' },
  { name: 'pr.lines_changed', type: 'number', description: 'Total lines added + deleted in PR' },
  { name: 'repo.open_issues', type: 'number', description: 'Open issue count' },
  { name: 'repo.open_prs', type: 'number', description: 'Open PR count' },
  { name: 'repo.pull_requests', type: 'array', description: 'List of open PRs with metadata' },
];
```

Add to `fetchData` switch (~line 100), using `httpGet` pattern:
```typescript
case 'pr.age': {
  const [owner, repo] = context.repo!.split('/');
  const prNumber = context.prNumber || (await this.getLatestPrNumber(creds, owner, repo));
  const h = { Authorization: `token ${creds.token}`, 'User-Agent': 'tinyops', Accept: 'application/vnd.github+json' };
  const pr = await this.httpGet(`https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}`, h) as any;
  const ageMs = Date.now() - new Date(pr.created_at).getTime();
  return Math.floor(ageMs / (1000 * 60 * 60 * 24)); // days
}

case 'pr.lines_changed': {
  const [owner, repo] = context.repo!.split('/');
  const prNumber = context.prNumber || (await this.getLatestPrNumber(creds, owner, repo));
  const h = { Authorization: `token ${creds.token}`, 'User-Agent': 'tinyops', Accept: 'application/vnd.github+json' };
  const pr = await this.httpGet(`https://api.github.com/repos/${owner}/${repo}/pulls/${prNumber}`, h) as any;
  return (pr.additions ?? 0) + (pr.deletions ?? 0);
}

case 'repo.pull_requests': {
  const [owner, repo] = context.repo!.split('/');
  const h = { Authorization: `token ${creds.token}`, 'User-Agent': 'tinyops', Accept: 'application/vnd.github+json' };
  const prs = await this.httpGet(
    `https://api.github.com/repos/${owner}/${repo}/pulls?state=open&per_page=100`,
    h
  ) as any[];
  return prs
    .filter((pr: any) => !pr.draft) // Exclude draft PRs by default
    .map((pr: any) => ({
      number: pr.number,
      title: pr.title,
      author: pr.user?.login,
      isDraft: pr.draft,
      age: Math.floor((Date.now() - new Date(pr.created_at).getTime()) / (1000 * 60 * 60 * 24)),
      additions: pr.additions ?? 0,
      deletions: pr.deletions ?? 0,
      linesChanged: (pr.additions ?? 0) + (pr.deletions ?? 0),
      url: pr.html_url,
      createdAt: pr.created_at,
      updatedAt: pr.updated_at,
    }));
}
```

Add helper method (returns `null` instead of throwing for empty repos):
```typescript
private async getLatestPrNumber(creds: any, owner: string, repo: string): Promise<number | null> {
  const h = { Authorization: `token ${creds.token}`, 'User-Agent': 'tinyops', Accept: 'application/vnd.github+json' };
  const prs = await this.httpGet(
    `https://api.github.com/repos/${owner}/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=1`,
    h
  ) as any[];
  return prs.length > 0 ? prs[0].number : null;
}
```

**Key fixes applied**:
- Uses `this.httpGet()` from `BaseProvider` instead of Octokit (matches codebase)
- Extends `ProviderContext` type to include `prNumber`
- `getLatestPrNumber` returns `null` instead of throwing on empty repos
- `repo.pull_requests` filters draft PRs by default
- Uses `pr.additions ?? 0` defensive access for fields that may be null in list responses

#### 5. Build Retroactive Scan API with Error Isolation
**File**: `apps/api/src/modules/pr-health/pr-health.service.ts` (NEW)
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts` (NEW)
**File**: `apps/api/src/modules/pr-health/pr-health.module.ts` (NEW)

**pr-health.service.ts** — with weighted health score, error isolation, parallel file checks, and deduplication:
```typescript
// Score weights per finding type
const SCORE_WEIGHTS: Record<string, number> = {
  stale_pr: 3,
  oversized_pr: 2,
  missing_tests: 2,
};

@Injectable()
export class PrHealthService {
  constructor(
    private readonly integrationsService: IntegrationsService,
    private readonly rulesService: RulesService,
  ) {}

  async scanRepository(orgId: string, repoFullName: string): Promise<ScanResult> {
    // 1. Fetch all open PRs (draft PRs already filtered by provider)
    let prs: any[];
    try {
      prs = await this.integrationsService.fetchData(
        orgId, 'github', 'repo.pull_requests', { repo: repoFullName }
      ) as any[];
    } catch (err: any) {
      if (err.message?.includes('401') || err.message?.includes('Bad credentials')) {
        throw new HttpException('GitHub token expired or invalid. Please reconnect GitHub.', 401);
      }
      if (err.message?.includes('404')) {
        throw new HttpException(`Repository "${repoFullName}" not found or not accessible.`, 404);
      }
      if (err.message?.includes('403') || err.message?.includes('rate limit')) {
        throw new HttpException('GitHub API rate limit reached. Please try again in a few minutes.', 429);
      }
      throw new HttpException('Failed to connect to GitHub. Please try again.', 502);
    }

    // 2. Handle empty repo
    if (prs.length === 0) {
      return {
        repo: repoFullName,
        totalPrs: 0,
        findings: [],
        score: 100,
        scannedAt: new Date().toISOString(),
        empty: true,
      };
    }

    // 3. For each PR, evaluate rules — with error isolation and parallel file checks
    const findings: Finding[] = [];

    // Batch file checks in groups of 10 for parallelism
    const BATCH_SIZE = 10;
    for (let i = 0; i < prs.length; i += BATCH_SIZE) {
      const batch = prs.slice(i, i + BATCH_SIZE);
      const fileResults = await Promise.allSettled(
        batch.map(pr =>
          this.integrationsService.fetchData(
            orgId, 'github', 'pr.files', { repo: repoFullName, prNumber: pr.number }
          )
        )
      );

      for (let j = 0; j < batch.length; j++) {
        const pr = batch[j];
        let prHasIssue = false;

        // Check stale
        if (pr.age > 7) {
          findings.push({
            prNumber: pr.number, prTitle: pr.title, author: pr.author,
            rule: 'stale_pr', severity: 'warning',
            detail: `Open for ${pr.age} days`, value: pr.age, url: pr.url,
          });
          prHasIssue = true;
        }

        // Check oversized
        if (pr.linesChanged > 500) {
          findings.push({
            prNumber: pr.number, prTitle: pr.title, author: pr.author,
            rule: 'oversized_pr', severity: 'warning',
            detail: `${pr.linesChanged} lines changed`, value: pr.linesChanged, url: pr.url,
          });
          prHasIssue = true;
        }

        // Check missing tests (with error isolation — skip if file fetch failed)
        const fileResult = fileResults[j];
        if (fileResult.status === 'fulfilled') {
          const files = fileResult.value as string[];
          const hasTests = files.some((f: string) => /\.(test|spec)\./i.test(f));
          if (!hasTests) {
            findings.push({
              prNumber: pr.number, prTitle: pr.title, author: pr.author,
              rule: 'missing_tests', severity: 'warning',
              detail: 'No test files in diff', value: 0, url: pr.url,
            });
            prHasIssue = true;
          }
        }
        // If file check failed, skip missing_tests silently (partial results > no results)

        if (!prHasIssue) {
          findings.push({
            prNumber: pr.number, prTitle: pr.title, author: pr.author,
            rule: 'healthy', severity: 'ok',
            detail: 'All checks passed', value: null, url: pr.url,
          });
        }
      }
    }

    // 4. Compute weighted health score (capped at one deduction per PR per rule)
    const totalPrs = prs.length;
    const issueFindings = findings.filter(f => f.severity === 'warning');
    // Deduplicate: count max one finding per PR per rule type
    const uniqueIssues = new Map<string, number>();
    for (const f of issueFindings) {
      const key = `${f.prNumber}:${f.rule}`;
      if (!uniqueIssues.has(key)) {
        uniqueIssues.set(key, SCORE_WEIGHTS[f.rule] ?? 1);
      }
    }
    const totalWeight = Array.from(uniqueIssues.values()).reduce((a, b) => a + b, 0);
    const maxPossibleWeight = totalPrs * (3 + 2 + 2); // max weight if every PR fails every check
    const score = totalPrs === 0 ? 100 : Math.round(Math.max(0, 100 - (totalWeight / maxPossibleWeight) * 100));

    // 5. Persist findings for deduplication (upsert)
    await this.upsertFindings(orgId, repoFullName, findings);

    return {
      repo: repoFullName, totalPrs, findings, score,
      scannedAt: new Date().toISOString(), empty: false,
    };
  }

  private async upsertFindings(orgId: string, repo: string, newFindings: Finding[]): Promise<void> {
    const db = getDb();
    const now = new Date();

    for (const f of newFindings) {
      if (f.severity === 'ok') continue;
      await db.insert(findings).values({
        orgId, repo, prNumber: f.prNumber, prTitle: f.prTitle, author: f.author,
        rule: f.rule, severity: f.severity, detail: f.detail, value: f.value, url: f.url,
        status: 'active', lastSeenAt: now,
      }).onConflictDoUpdate({
        target: [findings.orgId, findings.repo, findings.prNumber, findings.rule],
        set: { lastSeenAt: now, detail: f.detail, value: f.value },
      });
    }

    // Mark findings not seen in this scan as resolved
    const activePrNumbers = newFindings.filter(f => f.severity === 'warning').map(f => f.prNumber);
    // Findings for PRs no longer in the scan results get resolved
    await db.update(findings)
      .set({ status: 'resolved', resolvedAt: now })
      .where(and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repo),
        eq(findings.status, 'active'),
        // Only resolve if lastSeenAt is older than now (not updated in this scan)
        lt(findings.lastSeenAt, now),
      ));
  }

  async shouldAlert(orgId: string, repo: string, prNumber: number, rule: string): Promise<boolean> {
    const db = getDb();
    const [finding] = await db.select()
      .from(findings)
      .where(and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repo),
        eq(findings.prNumber, prNumber),
        eq(findings.rule, rule),
      ));

    if (!finding) return true;
    if (finding.status === 'snoozed' && finding.snoozedUntil && finding.snoozedUntil > new Date()) return false;
    if (finding.status === 'dismissed') return false;

    // Cooldown: don't alert again within 24 hours
    if (finding.lastAlertedAt) {
      const cooldownMs = 24 * 60 * 60 * 1000;
      if (Date.now() - finding.lastAlertedAt.getTime() < cooldownMs) return false;
    }
    return true;
  }

  async activatePack(orgId: string, repoFullName: string, orgPlan: string): Promise<Rule[]> {
    const liveRules = Object.values(PR_HEALTH_RULES)
      .filter(r => r.status === 'live')
      .map(r => r.yaml(repoFullName));

    return this.rulesService.activatePack(orgId, PR_HEALTH_PACK_ID, liveRules, orgPlan);
  }

  async deactivatePack(orgId: string): Promise<{ deleted: number }> {
    return this.rulesService.deactivatePack(orgId, PR_HEALTH_PACK_ID);
  }

  async getPackStatus(orgId: string): Promise<PackStatus> {
    const db = getDb();
    const packRules = await db
      .select()
      .from(rules)
      .where(and(eq(rules.orgId, orgId), eq(rules.packId, PR_HEALTH_PACK_ID)));

    return {
      activated: packRules.length > 0,
      rules: packRules,
      repo: (packRules[0]?.conditionConfig as any)?.repo ?? null,
      activatedAt: packRules[0]?.createdAt ?? null,
    };
  }

  async getHealthScore(orgId: string, repoFullName: string): Promise<HealthScore> {
    // Compute from findings table (NOT re-scanning — avoids GitHub API hit on every page load)
    const db = getDb();
    const activeFindings = await db.select()
      .from(findings)
      .where(and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repoFullName),
        eq(findings.status, 'active'),
      ));

    const issueCount = activeFindings.length;
    const stale = activeFindings.filter(f => f.rule === 'stale_pr').length;
    const oversized = activeFindings.filter(f => f.rule === 'oversized_pr').length;
    const missingTests = activeFindings.filter(f => f.rule === 'missing_tests').length;

    // Derive totalPrs from pack status repo's latest scan (approximate from findings)
    // Weighted score using same formula as scanRepository
    const totalWeight = stale * 3 + oversized * 2 + missingTests * 2;
    // Estimate totalPrs from unique PR numbers in findings (active + resolved recent)
    const allFindings = await db.select({ prNumber: findings.prNumber })
      .from(findings)
      .where(and(eq(findings.orgId, orgId), eq(findings.repo, repoFullName)));
    const totalPrs = new Set(allFindings.map(f => f.prNumber)).size || 1;
    const maxWeight = totalPrs * 7;
    const score = Math.round(Math.max(0, 100 - (totalWeight / maxWeight) * 100));

    // lastScannedAt from most recent finding update
    const lastSeen = activeFindings.length > 0
      ? activeFindings.reduce((max, f) => f.lastSeenAt > max ? f.lastSeenAt : max, activeFindings[0].lastSeenAt)
      : null;

    return {
      score, totalPrs, issues: issueCount,
      scannedAt: lastSeen?.toISOString() ?? new Date().toISOString(),
      breakdown: { stale, oversized, missingTests },
    };
  }

  async snoozeFinding(orgId: string, findingId: string, days: number): Promise<void> {
    const db = getDb();
    await db.update(findings)
      .set({ status: 'snoozed', snoozedUntil: new Date(Date.now() + days * 86400000) })
      .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
  }

  async dismissFinding(orgId: string, findingId: string): Promise<void> {
    const db = getDb();
    await db.update(findings)
      .set({ status: 'dismissed' })
      .where(and(eq(findings.id, findingId), eq(findings.orgId, orgId)));
  }

  async getActiveFindings(orgId: string, repo: string): Promise<any[]> {
    const db = getDb();
    return db.select()
      .from(findings)
      .where(and(
        eq(findings.orgId, orgId),
        eq(findings.repo, repo),
        eq(findings.status, 'active'),
      ))
      .orderBy(findings.lastSeenAt);
  }
}
```

**pr-health.controller.ts** — using correct `@Req() req: AuthenticatedRequest` pattern:
```typescript
@Controller('api/pr-health')
@UseGuards(JwtGuard, OrgGuard)
export class PrHealthController {
  constructor(private readonly prHealthService: PrHealthService) {}

  @Post('scan')
  async scan(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
    return this.prHealthService.scanRepository(req.user.orgId, body.repo);
  }

  @Post('activate')
  async activate(@Req() req: AuthenticatedRequest, @Body() body: { repo: string }) {
    // Fetch org plan from DB (orgPlan is NOT on JwtPayload — only userId, orgId, orgRole)
    const db = getDb();
    const [org] = await db.select({ plan: organizations.plan }).from(organizations).where(eq(organizations.id, req.user.orgId));
    return this.prHealthService.activatePack(req.user.orgId, body.repo, org?.plan ?? 'free');
  }

  @Post('deactivate')
  async deactivate(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.deactivatePack(req.user.orgId);
  }

  @Get('status')
  async status(@Req() req: AuthenticatedRequest) {
    return this.prHealthService.getPackStatus(req.user.orgId);
  }

  @Get('score')
  async score(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    return this.prHealthService.getHealthScore(req.user.orgId, repo);
  }

  @Get('findings')
  async findings(@Req() req: AuthenticatedRequest, @Query('repo') repo: string) {
    return this.prHealthService.getActiveFindings(req.user.orgId, repo);
  }

  @Post('findings/:id/snooze')
  async snooze(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() body: { days: number }) {
    return this.prHealthService.snoozeFinding(req.user.orgId, id, body.days);
  }

  @Post('findings/:id/dismiss')
  async dismiss(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.prHealthService.dismissFinding(req.user.orgId, id);
  }
}
```

**Key fixes applied**:
- Uses `@Req() req: AuthenticatedRequest` with `req.user.orgId` (correct codebase pattern)
- Uses `getDb()` inline (no injected `DrizzleService`)
- Weighted health score formula: stale=3, oversized=2, tests=2. Score capped per-PR, max deduction is proportional to max possible weight. A 1-PR repo with 1 stale issue scores ~71 (not 50 or below zero)
- Error isolation: GitHub API errors classified with user-friendly messages (401, 404, 429, 502)
- Per-PR file checks run in batches of 10 with `Promise.allSettled` — partial results preserved if some fail
- Findings persisted to DB with upsert — enables deduplication and snooze/dismiss
- `shouldAlert()` method: 24-hour cooldown prevents repeated alerts for same finding
- Snooze and dismiss endpoints with DB persistence (not localStorage)
- `deactivatePack` endpoint for clean removal
- Empty repo returns `{ empty: true, score: 100 }` with no findings
- Draft PRs filtered out at provider level
- `activatedAt` included in pack status (for Phase 5 PLG triggers)

#### 6. Add API Client Methods (Frontend)
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add PR Health API methods matching the plain-object arrow function pattern

```typescript
// PR Health Pack
scanRepository: (repo: string) =>
  request<ScanResult>('/api/pr-health/scan', { method: 'POST', body: JSON.stringify({ repo }) }),

activatePrHealthPack: (repo: string) =>
  request<Rule[]>('/api/pr-health/activate', { method: 'POST', body: JSON.stringify({ repo }) }),

deactivatePrHealthPack: () =>
  request<{ deleted: number }>('/api/pr-health/deactivate', { method: 'POST' }),

getPrHealthStatus: () =>
  request<PackStatus>('/api/pr-health/status'),

getPrHealthScore: (repo: string) =>
  request<HealthScore>(`/api/pr-health/score?repo=${encodeURIComponent(repo)}`),

getPrHealthFindings: (repo: string) =>
  request<Finding[]>(`/api/pr-health/findings?repo=${encodeURIComponent(repo)}`),

snoozeFinding: (id: string, days: number) =>
  request(`/api/pr-health/findings/${id}/snooze`, { method: 'POST', body: JSON.stringify({ days }) }),

dismissFinding: (id: string) =>
  request(`/api/pr-health/findings/${id}/dismiss`, { method: 'POST' }),
```

#### 7. Shared Frontend Types
**File**: `apps/web/src/lib/pr-health.ts` (NEW)
**Changes**: Shared types and utilities used across all PR Health components

```typescript
export interface Finding {
  prNumber: number;
  prTitle: string;
  author: string;
  rule: 'stale_pr' | 'oversized_pr' | 'missing_tests' | 'healthy';
  severity: 'warning' | 'ok';
  detail: string;
  value: number | null;
  url: string;
  id?: string;        // from DB
  status?: string;    // active, snoozed, dismissed, resolved
  lastSeenAt?: string;
  lastAlertedAt?: string;
}

export interface ScanResult {
  repo: string;
  totalPrs: number;
  findings: Finding[];
  score: number;
  scannedAt: string;
  empty: boolean;
}

export interface HealthScore {
  score: number;
  totalPrs: number;
  issues: number;
  scannedAt: string;
  breakdown: { stale: number; oversized: number; missingTests: number };
}

export interface PackStatus {
  activated: boolean;
  rules: any[];
  repo: string | null;
  activatedAt: string | null;
}

export type ScoreLabel = 'Good' | 'Fair' | 'Poor';

export function getScoreLabel(score: number): ScoreLabel {
  if (score >= 80) return 'Good';
  if (score >= 50) return 'Fair';
  return 'Poor';
}

export function getScoreColor(score: number): string {
  if (score >= 80) return 'text-success';
  if (score >= 50) return 'text-warning';
  return 'text-danger';
}

// Per-rule action labels for intelligent-feeling alerts
export const RULE_ACTIONS: Record<string, { primary: string; label: string }> = {
  stale_pr: { primary: 'Nudge on Slack', label: 'Stale' },
  oversized_pr: { primary: 'Suggest split', label: 'Oversized' },
  missing_tests: { primary: 'Comment reminder', label: 'No tests' },
};
```

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **PrHealthService.scanRepository**: Verify correct findings for stale/oversized/missing-tests PRs, verify healthy PRs produce "ok" findings, verify weighted score calculation (stale=3, oversized=2, tests=2), verify empty repo returns `{ empty: true, score: 100 }`, verify draft PRs excluded, verify partial results when file check fails
- **PrHealthService.scanRepository error handling**: Verify 401 → "token expired" message, 404 → "repo not found", 429 → "rate limit", generic → "failed to connect"
- **PrHealthService.shouldAlert**: Verify 24h cooldown, verify snoozed findings blocked, verify dismissed findings blocked, verify new finding returns true
- **PrHealthService.activatePack**: Verify 3 rules created with packId, verify HttpException 409 if already activated, verify validator.validate() is called
- **PrHealthService.deactivatePack**: Verify rules deleted, verify scheduler jobs removed
- **RulesService.countByOrg**: Verify pack rules excluded from count
- **RulesService.activatePack**: Verify rules created with correct packId, verify scheduler called with `{ id, trigger }` shape
- **GitHubProvider.fetchData('pr.age')**: Verify correct day calculation using httpGet
- **GitHubProvider.fetchData('pr.lines_changed')**: Verify additions + deletions sum
- **GitHubProvider.fetchData('repo.pull_requests')**: Verify PR metadata mapping, verify drafts filtered
- **GitHubProvider.getLatestPrNumber**: Verify returns null (not throw) for empty repos
- **Health score formula**: Verify 1 PR with 1 stale issue → ~71, verify 10 PRs with 3 issues → weighted correctly, verify multi-issue PR doesn't go below 0

#### Integration Tests
- **POST /api/pr-health/scan**: End-to-end scan with mocked GitHub API, verify response shape, verify findings persisted to DB
- **POST /api/pr-health/scan (errors)**: Verify 401/404/429 responses with user-friendly messages
- **POST /api/pr-health/activate**: Verify rules appear in DB with packId, verify validator called
- **POST /api/pr-health/deactivate**: Verify rules removed, verify scheduler cleaned up
- **GET /api/pr-health/status**: Verify activated/not-activated states, verify activatedAt included
- **POST /api/pr-health/findings/:id/snooze**: Verify status changes to snoozed
- **POST /api/pr-health/findings/:id/dismiss**: Verify status changes to dismissed

### Success Criteria

#### Automated Verification
- [ ] All unit tests passing
- [ ] Integration tests passing
- [ ] `packId` migration + findings table migration applied successfully
- [ ] `pnpm lint` passes
- [ ] `pnpm typecheck` passes

#### Manual Verification
- [ ] `POST /api/pr-health/scan` returns findings for a real repo
- [ ] Scan returns `{ empty: true }` for repo with 0 open PRs
- [ ] Scan returns user-friendly error for expired PAT (not 500)
- [ ] `POST /api/pr-health/activate` creates 3 rules, none count toward free quota
- [ ] `POST /api/pr-health/deactivate` cleanly removes all pack rules
- [ ] `GET /api/pr-health/status` correctly reports activation state + activatedAt
- [ ] Scan completes in <5 seconds for repos with ≤50 open PRs
- [ ] Same stale PR does not re-alert within 24 hours
- [ ] Snooze/dismiss persists across page reloads

---

## Phase 2: Onboarding — PR Health Activation Flow

### Overview
Build a 4-screen onboarding flow: Pack Discovery → GitHub Connection (if needed) → Repo Selection + Scan Reveal → Success Payoff. This is the core PLG experience.

### Implementation

#### 1. Add "PR Health" Sidebar Entry
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Add PR Health nav item with pulsing badge for unactivated state

Insert at position 1 in the `navItems` array (after Dashboard, before Rules):
```typescript
{ label: 'PR Health', href: '/dashboard/pr-health', icon: ShieldCheck },
```

Add pulsing dot badge for unactivated state (requires pack status check).

#### 2. PR Health Landing / Pack Discovery Page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` (NEW)
**Changes**: Shows pack discovery if not activated, dashboard if activated

This page checks `GET /api/pr-health/status`:
- If not activated → renders Pack Discovery screen (Screen 1.1 from UX review)
- If activated → renders PR Health Dashboard (Phase 3)

**Pack Discovery layout:**
- Shield icon hero with subtle rotation animation
- Headline: "Monitor your pull requests automatically"
- 5 rule pills in flex-wrap grid (3 live + 2 coming soon with clock badge)
- CTA: "Protect this repo in 30 seconds"
- Secondary link: "Already connected? Enable instantly"

#### 3. PR Health Onboarding Flow (4 Screens)
**File**: `apps/web/src/app/(dashboard)/pr-health/onboarding/page.tsx` (NEW)
**Changes**: Multi-step wizard for pack activation

**Screen flow:**
1. **GitHub Connection** — Skip if already connected (check integration status). Reuse existing PAT input pattern from onboarding. Add trust badge: "We only read PR metadata. No code access. No write actions." Include pre-filled token creation link: `https://github.com/settings/tokens/new?scopes=repo&description=TinyOps`. Honest copy: "Takes ~2 minutes to set up." On success, show green checkmark spring animation and auto-advance to screen 2 after 800ms.
2. **Repository Selection** — Reuse `repo-picker.tsx` component. Show repos sorted by open PR count (enriched via list response). "Select and Scan" CTA.
3. **Scan Reveal** — The signature animation. Call `POST /api/pr-health/scan`. Animate findings one-by-one with 400ms stagger. Progress bar animates 0→100% over scan duration. **Empty state**: If scan returns `{ empty: true }`, show "This repo has no open PRs right now. PR Health will monitor new PRs as they open" with green shield. **Error state**: Classify scan errors (token expired → "Reconnect GitHub", repo not found → "Check repo name", rate limit → "Try again in a few minutes").
4. **Success Payoff** — Health score gauge (radial SVG arc, animates 0→score). Score label below: "Good"/"Fair"/"Poor" using `getScoreLabel()`. 5 rule checklist (3 active, 2 "coming soon"). Call `POST /api/pr-health/activate` in background. CTA: "Go to PR Health Dashboard." Secondary ghost link: "Customize thresholds".

#### 4. Scan Reveal Component
**File**: `apps/web/src/components/pr-health/scan-reveal.tsx` (NEW)

```typescript
interface ScanRevealProps {
  repo: string;
  onComplete: (result: ScanResult) => void;
}
```

Animated progressive reveal:
- Thin progress bar (`h-1 bg-accent`) animating width 0→100%
- Status text cycling: "Connecting to GitHub..." → "Fetching open PRs..." → "Analyzing PR #NNN..."
- Finding rows appear with stagger: `motion.div initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}`
- Green check for healthy, amber warning for issues
- Fallback for slow connections: "Taking longer than expected..." at 5s mark

#### 5. Health Score Gauge Component
**File**: `apps/web/src/components/pr-health/health-score-gauge.tsx` (NEW)

```typescript
interface HealthScoreGaugeProps {
  score: number; // 0-100
  size?: 'sm' | 'md' | 'lg'; // 48px, 80px, 120px
}
```

Radial SVG arc with animated `strokeDashoffset`. Color segments: red (<50), amber (50-79), green (80+). Score number animates from 0 using counter animation pattern from `savings-banner.tsx`.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **ScanReveal**: Verify findings render with correct severity icons, verify progress bar reaches 100%
- **HealthScoreGauge**: Verify correct color for each score range, verify SVG arc math
- **Pack Discovery page**: Verify CTA navigates to onboarding, verify "already connected" link behavior

#### Integration Tests
- **Onboarding flow**: Full end-to-end flow with mocked API — connect GitHub → select repo → scan → activate → redirect to dashboard

### Success Criteria

#### Automated Verification
- [ ] Component unit tests passing
- [ ] `pnpm lint` and `pnpm typecheck` pass
- [ ] No console errors in onboarding flow

#### Manual Verification
- [ ] Complete onboarding flow in browser: connect GitHub → pick repo → see scan reveal → see health score → land on dashboard
- [ ] Scan Reveal animation feels smooth (no jank, proper stagger timing)
- [ ] Skip GitHub connection screen if already connected
- [ ] "Coming soon" badges show on Review SLA and Risky Merge rules
- [ ] Health score gauge displays correct color based on score

---

## Phase 3: Dashboard — PR Health Monitoring View

### Overview
Build the purpose-built PR Health dashboard with health score, active alerts with inline actions, trend sparkline, and rule activity breakdown. This is what users see daily after activation.

### Implementation

#### 1. PR Health Dashboard Page
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
**Changes**: Add dashboard view (shown when pack is activated)

**Layout structure** (matches UX review Screen 2.1):
- **Header row**: "PR Health" title, repo selector dropdown, period toggle (7d/30d), refresh button, **"Last scanned: 5m ago" heartbeat timestamp** (proves system is alive), **"Monitoring active" pulse badge** (green dot with CSS pulse animation)
- **Stat cards grid** (4 columns): Health Score (hero, larger, with "Good"/"Fair"/"Poor" label), Open PRs, Issues, Avg Age — all with `Skeleton` loading states during fetch
- **Active Alerts section**: List of current issues with per-rule-type inline actions (see AlertCard below)
- **Bottom row** (2 columns): Health Trend sparkline, Rule Activity breakdown
- **Connection error banner**: If scan returns 401, show "GitHub connection lost. [Reconnect →]" banner at top

Data source: `GET /api/pr-health/score?repo=X` for stats, `GET /api/pr-health/findings?repo=X` for active findings (from DB — not re-scanning on every page load). Refresh button triggers a fresh `POST /api/pr-health/scan`.

#### 2. Active Alert Cards with Actions
**File**: `apps/web/src/components/pr-health/alert-card.tsx` (NEW)

```typescript
interface AlertCardProps {
  finding: Finding;
  onNudge: (finding: Finding) => void;
  onSnooze: (finding: Finding, days: number) => void;
  onDismiss: (finding: Finding) => void;
}
```

Each alert shows: warning icon, PR title (linked to GitHub), rule name + metric, author. **Per-rule-type inline actions** (intelligent, not generic):
- **Stale PR**: "Nudge on Slack" (primary), "View PR", "Snooze 3d"
- **Oversized PR**: "Suggest split" (comments with split guidance), "View PR", "Dismiss"
- **Missing Tests**: "Comment reminder" (comments on PR), "View PR", "Dismiss"
- Actions use `RULE_ACTIONS` mapping from `lib/pr-health.ts`

**Snooze/Dismiss state**: Persisted to backend findings table via `POST /api/pr-health/findings/:id/snooze` and `POST /api/pr-health/findings/:id/dismiss`. No localStorage dependency.

**Alert stagger timing**: 200ms per row (not default 60ms) — slower stagger makes alerts feel purposeful, matches UX review spec.

#### 3. Health Trend Sparkline
**File**: `apps/web/src/components/pr-health/health-sparkline.tsx` (NEW)

Lightweight SVG sparkline (no chart library). 7 or 30 data points. Fill below line with `accent/5`. Current value + delta from start of period.

**Data**: For MVP, compute from scan results. Phase 4+ adds historical score storage.

#### 4. Rule Activity Breakdown
**File**: `apps/web/src/components/pr-health/rule-activity.tsx` (NEW)

Horizontal bar chart showing alert count per rule type. Compact layout — rule name on left, filled bar, count on right.

#### 5. Empty State
When pack is activated but repo has 0 open PRs:
- Green shield checkmark animation
- "No open PRs — your repo is healthy!"
- "We'll notify you when a new PR needs attention."

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **AlertCard**: Verify correct actions shown per rule type, verify snooze hides card, verify dismiss hides card
- **HealthSparkline**: Verify SVG renders correct number of points, verify delta calculation
- **RuleActivity**: Verify correct counts per rule type
- **Empty state**: Verify shown when totalPrs === 0

#### Integration Tests
- **Dashboard page**: Verify stat cards show correct values from API, verify alerts list renders findings, verify refresh button re-fetches data

### Success Criteria

#### Automated Verification
- [ ] Component tests passing
- [ ] `pnpm lint` and `pnpm typecheck` pass
- [ ] No layout shifts on data load

#### Manual Verification
- [ ] Dashboard shows correct health score with animated gauge
- [ ] Alert cards display with correct severity and inline actions
- [ ] "View PR" opens correct GitHub URL in new tab
- [ ] Snooze/Dismiss work (persisted via backend API)
- [ ] Empty state displays correctly for repos with 0 open PRs
- [ ] Period toggle (7d/30d) updates stat cards
- [ ] Responsive layout works on common screen widths

---

## Phase 4: Notifications + Rule Configuration

### Overview
Add in-app notification bell, Slack Block Kit alerts for PR Health findings, and a rule configuration UI with collapsible cards and slider controls.

### Implementation

#### 1. In-App Notification Bell
**File**: `apps/web/src/components/pr-health/notification-bell.tsx` (NEW)

Bell icon in PR Health page header (scoped to PR Health initially — promotes to global header in Phase 5) with badge count. Click opens dropdown panel with spring animation (`initial={{ opacity: 0, scale: 0.95, y: -8 }}`). Each notification has: severity icon, PR description, timestamp, quick actions (View, Snooze, Dismiss), **unread indicator dot** (`h-2 w-2 rounded-full bg-accent`).

**State**: Notifications derived from findings table (active findings = unread notifications). "Mark all read" button sets a `lastReadAt` timestamp in localStorage. Badge count = findings with `lastSeenAt > lastReadAt`.

**Empty state**: "No new notifications. Your PRs are healthy." with green checkmark.

**Alert deduplication**: Notifications are sourced from the `findings` table with its 24-hour cooldown. A stale PR detected at 9am will NOT re-notify at 10am, 11am, etc. Only new findings or state changes trigger new notifications.

#### 2. Slack Block Kit Alerts
**File**: `apps/api/src/modules/pr-health/pr-health-slack.service.ts` (NEW)

Build Slack Block Kit JSON for PR Health alerts (see UX review Screen 4.2). Includes: header, repo/rule fields, PR details with link, action buttons (View PR, Snooze, Mute Rule), context footer with TinyOps dashboard link.

Integrate with existing Slack provider's `send_message` action but use Block Kit `blocks` parameter instead of plain text.

#### 3. Rule Configuration UI
**File**: `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx` (NEW)

**Collapsible rule config cards** (UX review Screen 3.1):
- Each rule in a collapsible card: title, one-line description, enable/disable toggle
- Expanded view: threshold slider, notification config (`grid grid-cols-2 gap-4` layout with channel selector + frequency dropdown), **social proof line** ("Default: 7 days · Teams avg: 5 days")
- "Coming soon" badge for Review SLA and Risky Merge (non-interactive, muted styling)
- **Sticky Save/Reset footer**: Appears with fade-in when changes are detected, stays at bottom of viewport if content scrolls
- **"Disable PR Health Pack" danger button** at bottom of settings — calls `POST /api/pr-health/deactivate`

#### 4. Threshold Slider Component
**File**: `apps/web/src/components/pr-health/threshold-slider.tsx` (NEW)

```typescript
interface ThresholdSliderProps {
  min: number;
  max: number;
  value: number;
  defaultValue: number; // shows marker on track
  unit: string; // "days", "lines", "hours"
  onChange: (value: number) => void;
}
```

Custom `<input type="range">` styled with Tailwind. Default value marker on track. Min/max labels at ends.

#### 5. Rule Config Card Component
**File**: `apps/web/src/components/pr-health/rule-config-card.tsx` (NEW)

```typescript
interface RuleConfigCardProps {
  title: string;
  description: string;
  enabled: boolean;
  status: 'live' | 'coming_soon';
  onToggle: (enabled: boolean) => void;
  children: ReactNode;
}
```

Collapsible with AnimatePresence height animation. Toggle switch with spring animation. Chevron rotates on expand.

#### 6. Update Pack Rule Thresholds API
**File**: `apps/api/src/modules/pr-health/pr-health.controller.ts`
**Changes**: Add PUT endpoint for updating pack rule thresholds

```typescript
@Put('rules/:ruleId/threshold')
async updateThreshold(
  @Req() req: AuthenticatedRequest,
  @Param('ruleId') ruleId: string,
  @Body() body: { value: number },
) {
  return this.prHealthService.updateRuleThreshold(req.user.orgId, ruleId, body.value);
}
```

This modifies the condition `value` in the rule's YAML and re-parses.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- **NotificationBell**: Verify badge count, verify dropdown renders notifications, verify mark-all-read clears badge
- **ThresholdSlider**: Verify value updates on drag, verify default marker position
- **RuleConfigCard**: Verify expand/collapse, verify toggle calls onToggle, verify "coming soon" non-interactive
- **Slack Block Kit builder**: Verify correct JSON structure, verify PR details included

#### Integration Tests
- **Settings page**: Verify all 5 rules render (3 live, 2 coming soon), verify threshold changes persist via API
- **PUT /api/pr-health/rules/:id/threshold**: Verify YAML updated, verify condition value changed

### Success Criteria

#### Automated Verification
- [ ] Component tests passing
- [ ] API endpoint tests passing
- [ ] `pnpm lint` and `pnpm typecheck` pass

#### Manual Verification
- [ ] Notification bell shows count badge with correct number
- [ ] Notification dropdown displays alerts with correct content
- [ ] Rule config cards expand/collapse smoothly
- [ ] Threshold slider updates value and shows default marker
- [ ] Toggle enables/disables individual pack rules
- [ ] "Coming soon" rules are visually distinct and non-interactive
- [ ] Slack alerts render correctly in Slack (test with Block Kit Builder)
- [ ] Save changes persists threshold updates

---

## Phase 5: Expansion — Email Digest, PLG Upsell, Growth Hooks

### Overview
Add daily email digest (the default notification mode for retention), contextual upgrade/expansion prompts, and team invite flow. These are PLG growth mechanisms that convert free users to paid, not billing features.

### Implementation

#### 1. Daily Email Digest
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts` (NEW)
**File**: `apps/api/src/workers/pr-health-digest.worker.ts` (NEW)

BullMQ scheduled job running daily at 9am (configurable). For each org with an active PR Health Pack:
1. Fetch active findings from the findings table
2. Compute current health score
3. Build email with: health score + trend, issue cards with deep links, weekly metrics (avg time to merge, issues resolved after TinyOps alert)
4. Send via existing Email provider (Resend)

Email includes: unsubscribe link, notification preferences link, "Impact" attribution ("5 stale PRs were resolved after TinyOps flagged them").

#### 2. Contextual Multi-Repo Upgrade Prompt
**File**: `apps/web/src/components/pr-health/upgrade-banner.tsx` (NEW)

**Trigger**: User has 1 repo protected + 7 days since `activatedAt` (from pack status). Shows inline banner at bottom of dashboard:
- "Protect more repos — Add owner/backend and owner/infra for full team visibility"
- CTA: "Add Another Repo" (leads to plan comparison if on Free)
- "Maybe Later" dismisses for 7 days (localStorage flag with timestamp)
- Does NOT appear if user is on paid plan with multi-repo enabled

Container: `rounded-xl border border-accent/10 bg-gradient-to-r from-accent/5 to-transparent p-5`

#### 3. Upgrade Modal
**File**: `apps/web/src/components/pr-health/upgrade-modal.tsx` (NEW)

**Trigger**: User tries to add second repo on Free plan. Side-by-side plan comparison (Free vs Pro). Pro card has accent border highlight and "Recommended" badge. Soft dismiss: "Not ready? You can still customize your free repo."

#### 4. Team Expansion Prompt
**File**: `apps/web/src/components/pr-health/team-invite-prompt.tsx` (NEW)

**Trigger**: User's PR Health dashboard shows PRs from 3+ unique authors + 14 days since activation. Shows real contributor names from PR metadata: "Invite @alice, @bob, and @charlie to TinyOps so they can see their PR health."

CTA: "Invite Team Members" (generates shareable invite link). "Not Now" dismisses for 14 days.

#### 5. Pack Discovery Enhancement
**File**: `apps/web/src/components/pr-health/pack-preview.tsx` (NOW SPECIFIED)

Shows all 5 rules in a flex-wrap grid of compact cards. Each card: icon + rule name + threshold. Live rules have green dot. Coming soon rules have clock icon + "Notify me when available" text link that stores interest (for future email when rule ships).

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **UpgradeBanner**: Verify shows after 7 days, verify hidden on paid plan, verify dismiss persists 7 days
- **UpgradeModal**: Verify plan comparison renders, verify soft dismiss works
- **TeamInvitePrompt**: Verify shows after 14 days + 3 authors, verify real names from findings
- **DigestService**: Verify email content includes score + findings + attribution

#### Integration Tests
- **Digest worker**: Verify daily job schedules, verify email sent for active packs, verify skipped for inactive

### Success Criteria

#### Automated Verification
- [ ] Component tests passing
- [ ] Digest worker tests passing
- [ ] `pnpm lint` and `pnpm typecheck` pass

#### Manual Verification
- [ ] Email digest arrives with correct health score and findings
- [ ] Upgrade banner appears after 7 days of use (test with mock activatedAt)
- [ ] Upgrade modal appears when attempting to add second repo on Free
- [ ] Team invite prompt appears after 14 days with 3+ authors
- [ ] All dismiss/snooze timings work correctly

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

**Test pyramid:**
- **Unit tests** (majority): Individual service methods, component rendering, utility functions
- **Integration tests** (some): API endpoint behavior with mocked providers, full onboarding flow

## Performance Considerations

- **Scan speed**: Retroactive scan must complete in <5s for ≤50 open PRs. Per-PR file checks run in parallel batches of 10 (`Promise.allSettled`). Failed checks produce partial results, not scan failure.
- **GitHub rate limiting**: Scan fetches N+1 requests (1 PR list + N file checks). For repos with >50 PRs, paginate and show first 50 with "more available" indicator. Authenticated rate limit is 5000/hour — a 50-PR scan uses 51 requests.
- **Dashboard page load**: Does NOT trigger a fresh scan. Uses `GET /api/pr-health/findings` (DB query) for alerts and cached score. Only the refresh button triggers `POST /api/pr-health/scan`. This prevents rate limit exhaustion from page navigation.
- **Health score caching**: Phase 1 computes on-demand per scan. Score is implicitly cached by scan frequency (stale PR rule polls hourly). Future: dedicated score history table.
- **Alert deduplication**: Findings table with upsert prevents duplicate alerts. 24-hour cooldown on `shouldAlert()` prevents notification spam. Same stale PR generates max 1 alert per day.
- **Animations**: All animations use `transform` and `opacity` only (GPU-composited). No layout thrashing. Alert stagger at 200ms (not 60ms) for purposeful feel.

## Migration Notes

- **Database**: Two migrations: (1) add `pack_id` column to `rules` table (nullable), (2) create `findings` table for alert deduplication/state
- **Existing rules**: Unaffected. Only new pack-created rules get `packId` set.
- **Existing onboarding**: Unchanged. PR Health has its own dedicated flow.
- **Plan limits**: `countByOrg` change is backwards-compatible (excludes pack rules, which don't exist until pack is activated).
- **Provider context**: `ProviderContext` type in `base.provider.ts` extended with optional `prNumber` — backwards-compatible, existing checks ignore it.

## File Structure Summary

```
packages/
├── shared/src/constants/
│   └── pr-health-pack.ts          (NEW) Pack definitions + score weights
├── db/src/schema/
│   ├── rules.ts                   (MODIFIED) Add packId column
│   └── findings.ts                (NEW) Alert deduplication + state table

apps/api/src/modules/
├── pr-health/
│   ├── pr-health.module.ts        (NEW) NestJS module
│   ├── pr-health.controller.ts    (NEW) API endpoints (scan, activate, deactivate, findings, snooze, dismiss)
│   ├── pr-health.service.ts       (NEW) Scan, activate, score, deduplication
│   ├── pr-health-slack.service.ts (NEW) Slack Block Kit builder
│   └── pr-health-digest.service.ts (NEW) Daily email digest (Phase 5)
├── rules/
│   └── rules.service.ts           (MODIFIED) activatePack, deactivatePack, quota exclusion
├── integrations/
│   ├── base.provider.ts           (MODIFIED) Extend ProviderContext with prNumber
│   └── providers/
│       └── github.provider.ts     (MODIFIED) Add pr.age, pr.lines_changed, repo.pull_requests
└── workers/
    └── pr-health-digest.worker.ts (NEW) BullMQ daily digest job (Phase 5)

apps/web/src/
├── app/(dashboard)/dashboard/pr-health/
│   ├── page.tsx                   (NEW) Dashboard / pack discovery
│   └── settings/
│       └── page.tsx               (NEW) Rule configuration + pack deactivation
├── app/(dashboard)/pr-health/onboarding/
│   └── page.tsx                   (NEW) 4-screen activation flow
├── components/pr-health/
│   ├── health-score-gauge.tsx     (NEW) Radial SVG gauge with score label
│   ├── scan-reveal.tsx            (NEW) Scan animation with error/empty states
│   ├── alert-card.tsx             (NEW) Alert with per-rule-type inline actions
│   ├── rule-config-card.tsx       (NEW) Collapsible config card
│   ├── threshold-slider.tsx       (NEW) Range slider with default marker
│   ├── health-sparkline.tsx       (NEW) SVG sparkline
│   ├── notification-bell.tsx      (NEW) PR Health page notification bell
│   ├── pack-preview.tsx           (NEW) Rule pills preview with "notify me" for coming soon
│   ├── upgrade-banner.tsx         (NEW) Contextual multi-repo prompt (Phase 5)
│   ├── upgrade-modal.tsx          (NEW) Plan comparison modal (Phase 5)
│   └── team-invite-prompt.tsx     (NEW) Team expansion with real names (Phase 5)
├── components/dashboard/
│   └── sidebar.tsx                (MODIFIED) Add PR Health nav item
└── lib/
    ├── api-client.ts              (MODIFIED) Add PR Health API methods (plain object pattern)
    └── pr-health.ts               (NEW) Shared types, score utilities, rule action mapping
```

## References

- Original ticket: GitHub Issue #37
- Business review: `.context/business-review-pr-health.md`
- Consumer review: `.context/consumer-review-pr-health.md`
- UX review: `.context/ux-review-pr-health.md`
- Senior review (R1): `.context/senior-review-plan-r1.md`
- Consumer review of plan (R1): `.context/consumer-review-plan-r1.md`
- UX review of plan (R1): `.context/ux-review-plan-r1.md`
- Validation review (R1): `.context/validation-review-r1.md`
- Rule engine: `apps/api/src/modules/engine/executor.service.ts`
- GitHub provider: `apps/api/src/modules/integrations/providers/github.provider.ts`
- Base provider (context type): `apps/api/src/modules/integrations/base.provider.ts`
- Rule schema validation: `packages/shared/src/validation/rule-schema.ts`
- Rule validator (WEBHOOK_ONLY): `apps/api/src/modules/rules/rule-validator.service.ts`
- Rule templates: `apps/web/src/lib/templates.ts`
- Onboarding: `apps/web/src/app/(dashboard)/onboarding/page.tsx`
- Design system: `apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`
