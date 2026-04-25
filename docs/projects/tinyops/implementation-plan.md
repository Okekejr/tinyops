## AI Context Summary

- **Purpose**: Complete implementation plan for TinyOps — a simple developer workflow automation platform ("GitHub Actions for everything that isn't CI/CD")
- **Use When**: Starting development of TinyOps, onboarding contributors, or reviewing architecture decisions
- **Key Components**: Rule engine, YAML parser, trigger system (schedule/webhook/polling), condition evaluator, action executor, visual rule builder, dashboard, integrations (GitHub/Vercel/Supabase/Slack/Email), billing (Stripe), auth (email/password + GitHub OAuth)
- **Critical Dependencies**: NestJS, Next.js, PostgreSQL, BullMQ, Redis, Stripe, Railway (API), Vercel (frontend)
- **Common Patterns**: Monorepo (Turborepo), shared database with tenant isolation via `org_id`, timeout-enforced rule execution, TDD per phase
- **Related Files**: `.context/tinyops-research.md`, `docs/projects/tinyops/implementation-plan.md`

# TinyOps Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in all phases to ensure tests follow established standards

## Overview

TinyOps is a developer workflow automation platform that lets developers define simple rules — trigger → condition → action — across their modern dev stack. Think "GitHub Actions for everything that isn't CI/CD." Rules are defined in YAML or via a visual builder, and execute with timeout enforcement in BullMQ workers.

**Strategic north star:** Simplicity is the differentiator. We are NOT building a general-purpose workflow engine. We are building dead-simple rules that connect the tools developers already use.

**Target:** Ship v1 in 8 weeks with 5 integrations (GitHub, Vercel, Supabase, Slack, Email), get 100 users, let them decide what to build next.

## Architecture Decisions (Locked In)

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Repo structure | Turborepo monorepo | Shared types, single CI, atomic deploys |
| Frontend | Next.js (App Router) | Landing page + dashboard in one app |
| Backend | NestJS | Modular, TypeScript, good for workers |
| Database | PostgreSQL (shared, tenant isolation via `org_id`) | Simple, proven, avoids schema-per-tenant complexity |
| Queue | BullMQ + Redis | Scheduled triggers, job retries, rate limiting |
| Execution | Timeout-enforced execution (v1 is declarative only — no custom code) | Per-rule timeouts + per-provider HTTP timeouts prevent runaway API calls |
| Auth | Email/password + GitHub OAuth | Simple, dev-friendly, NextAuth.js |
| Hosting | Vercel (frontend) + Railway (API + workers + PostgreSQL + Redis) | Emmanuel's existing stack, fast deploys |
| Rule definition | YAML + visual builder | YAML for power users, visual builder for accessibility |
| Landing page | Part of Next.js app | One deployment, shared components |

## What We're NOT Doing

- No visual workflow/pipeline builder (not a Pipedream clone)
- No custom code execution in rules (v1 is declarative only)
- No self-hosting support in v1
- No mobile app
- No SSO/SAML (that's Business tier, post-launch)
- No custom integrations API (v1 ships with 5 built-in only)
- No AI-powered rule suggestions (keep it simple)
- No real-time WebSocket rule editing (polling is fine for v1)
- No multiple connections per provider (one GitHub account, one Supabase project per org — `UNIQUE(org_id, provider)` constraint)

## Monorepo Structure

```
tinyops/
├── turbo.json
├── package.json
├── packages/
│   ├── shared/                  # Shared types, constants, validation
│   │   ├── src/
│   │   │   ├── types/
│   │   │   │   ├── rule.ts      # Rule, Trigger, Condition, Action types
│   │   │   │   ├── integration.ts
│   │   │   │   ├── execution.ts
│   │   │   │   └── user.ts
│   │   │   ├── validation/
│   │   │   │   └── rule-schema.ts  # Zod schemas for rule YAML validation
│   │   │   └── constants/
│   │   │       ├── integrations.ts
│   │   │       └── limits.ts       # Free: 5 rules, Pro: 50, etc.
│   │   └── package.json
│   └── db/                       # Drizzle ORM schema + migrations
│       ├── src/
│       │   ├── schema/
│       │   │   ├── users.ts
│       │   │   ├── organizations.ts
│       │   │   ├── rules.ts
│       │   │   ├── executions.ts
│       │   │   └── integrations.ts
│       │   ├── migrations/
│       │   └── index.ts
│       ├── drizzle.config.ts
│       └── package.json
├── apps/
│   ├── web/                      # Next.js — landing page + dashboard
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── (marketing)/   # Landing page routes
│   │   │   │   │   ├── page.tsx
│   │   │   │   │   ├── pricing/
│   │   │   │   │   └── docs/
│   │   │   │   ├── (dashboard)/   # Authenticated dashboard routes
│   │   │   │   │   ├── layout.tsx
│   │   │   │   │   ├── rules/
│   │   │   │   │   │   ├── page.tsx        # Rules list
│   │   │   │   │   │   ├── new/page.tsx    # Create rule (visual builder)
│   │   │   │   │   │   └── [id]/page.tsx   # Edit rule
│   │   │   │   │   ├── logs/
│   │   │   │   │   │   └── page.tsx        # Execution logs
│   │   │   │   │   ├── integrations/
│   │   │   │   │   │   └── page.tsx        # Manage connected services
│   │   │   │   │   └── settings/
│   │   │   │   │       └── page.tsx        # Account, billing, team
│   │   │   │   ├── api/
│   │   │   │   │   └── auth/[...nextauth]/ # NextAuth routes
│   │   │   │   └── layout.tsx
│   │   │   ├── components/
│   │   │   │   ├── rule-builder/   # Visual rule builder components
│   │   │   │   │   ├── trigger-picker.tsx
│   │   │   │   │   ├── condition-editor.tsx
│   │   │   │   │   ├── action-picker.tsx
│   │   │   │   │   └── yaml-editor.tsx
│   │   │   │   ├── dashboard/
│   │   │   │   └── marketing/
│   │   │   └── lib/
│   │   │       ├── auth.ts
│   │   │       └── api-client.ts
│   │   ├── next.config.js
│   │   └── package.json
│   └── api/                      # NestJS — backend API + workers
│       ├── src/
│       │   ├── modules/
│       │   │   ├── auth/
│       │   │   │   ├── auth.module.ts
│       │   │   │   ├── auth.controller.ts
│       │   │   │   ├── auth.service.ts
│       │   │   │   └── guards/
│       │   │   │       ├── jwt.guard.ts
│       │   │   │       └── org.guard.ts     # Tenant isolation guard
│       │   │   ├── rules/
│       │   │   │   ├── rules.module.ts
│       │   │   │   ├── rules.controller.ts
│       │   │   │   ├── rules.service.ts
│       │   │   │   ├── rule-parser.service.ts    # YAML → Rule object
│       │   │   │   └── rule-validator.service.ts
│       │   │   ├── engine/
│       │   │   │   ├── engine.module.ts
│       │   │   │   ├── trigger.service.ts        # Manages trigger registration
│       │   │   │   ├── condition.service.ts       # Evaluates conditions
│       │   │   │   ├── action.service.ts          # Executes actions
│       │   │   │   ├── executor.service.ts        # Orchestrates trigger→condition→action
│       │   │   │   └── execution-guard.service.ts  # Timeout-enforced execution wrapper
│       │   │   ├── scheduler/
│       │   │   │   ├── scheduler.module.ts
│       │   │   │   └── scheduler.service.ts       # BullMQ cron job management
│       │   │   ├── integrations/
│       │   │   │   ├── integrations.module.ts
│       │   │   │   ├── integrations.controller.ts
│       │   │   │   ├── integrations.service.ts
│       │   │   │   ├── providers/
│       │   │   │   │   ├── github.provider.ts
│       │   │   │   │   ├── vercel.provider.ts
│       │   │   │   │   ├── supabase.provider.ts
│       │   │   │   │   ├── slack.provider.ts
│       │   │   │   │   └── email.provider.ts
│       │   │   │   └── base.provider.ts           # Abstract provider interface
│       │   │   ├── executions/
│       │   │   │   ├── executions.module.ts
│       │   │   │   ├── executions.controller.ts
│       │   │   │   └── executions.service.ts      # Execution log CRUD
│       │   │   ├── billing/
│       │   │   │   ├── billing.module.ts
│       │   │   │   ├── billing.controller.ts
│       │   │   │   ├── billing.service.ts
│       │   │   │   └── stripe-webhook.service.ts
│       │   │   └── organizations/
│       │   │       ├── organizations.module.ts
│       │   │       ├── organizations.controller.ts
│       │   │       └── organizations.service.ts
│       │   ├── workers/
│       │   │   ├── rule-executor.worker.ts        # BullMQ worker: runs rules
│       │   │   ├── webhook-processor.worker.ts    # Processes incoming webhooks
│       │   │   ├── stale-execution-cleanup.worker.ts  # Marks orphaned 'running' executions as 'timeout'
│       │   │   └── log-retention.worker.ts        # Nightly pruning of old execution logs
│       │   ├── app.module.ts
│       │   └── main.ts
│       ├── test/
│       └── package.json
└── .github/
    └── workflows/
        └── ci.yml
```

## Database Schema

```sql
-- Tenant isolation: every table has org_id, every query filters by it

CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           VARCHAR(255) UNIQUE NOT NULL,
    password_hash   VARCHAR(255),          -- NULL for OAuth-only users
    name            VARCHAR(255),
    avatar_url      TEXT,
    github_id       VARCHAR(100) UNIQUE,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE organizations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            VARCHAR(255) NOT NULL,
    slug            VARCHAR(100) UNIQUE NOT NULL,
    owner_id        UUID REFERENCES users(id) NOT NULL,
    plan            VARCHAR(20) DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'team', 'business')),
    stripe_customer_id    VARCHAR(255),
    stripe_subscription_id VARCHAR(255),
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE org_members (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
    user_id         UUID REFERENCES users(id) ON DELETE CASCADE NOT NULL,
    role            VARCHAR(20) DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(org_id, user_id)
);

CREATE TABLE integrations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
    provider        VARCHAR(50) NOT NULL,  -- 'github', 'vercel', 'supabase', 'slack', 'email'
    credentials     JSONB NOT NULL,        -- Encrypted tokens/keys (encrypted at app level)
    config          JSONB DEFAULT '{}',    -- Provider-specific settings
    status          VARCHAR(20) DEFAULT 'active',
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(org_id, provider)
);

CREATE TABLE rules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    yaml_source     TEXT NOT NULL,          -- Original YAML definition
    parsed_rule     JSONB NOT NULL,         -- Parsed trigger/condition/action structure
    enabled         BOOLEAN DEFAULT true,
    trigger_type    VARCHAR(20) NOT NULL,   -- 'schedule', 'webhook', 'poll'
    trigger_config  JSONB NOT NULL,         -- Cron expression, webhook path, poll interval
    condition_config JSONB,                 -- Condition expression tree
    action_config   JSONB NOT NULL,         -- Action definition
    webhook_secret  VARCHAR(64),            -- Secret for webhook trigger URLs (auto-generated)
    last_run_at     TIMESTAMPTZ,
    last_status     VARCHAR(20),            -- 'success', 'failure', 'skipped'
    run_count       INTEGER DEFAULT 0,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE executions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
    rule_id         UUID REFERENCES rules(id) ON DELETE CASCADE NOT NULL,
    idempotency_key VARCHAR(255) UNIQUE,    -- Prevents duplicate webhook-triggered executions
    status          VARCHAR(20) NOT NULL,   -- 'running', 'success', 'failure', 'skipped', 'timeout'
    trigger_data    JSONB,                  -- What triggered the run
    condition_result BOOLEAN,               -- Did condition pass?
    action_result   JSONB,                  -- Action output/response
    error           TEXT,                   -- Error message if failed
    duration_ms     INTEGER,               -- Execution time
    started_at      TIMESTAMPTZ DEFAULT NOW(),
    completed_at    TIMESTAMPTZ
);

-- Indexes for tenant isolation and common queries
CREATE INDEX idx_rules_org_id ON rules(org_id);
CREATE INDEX idx_rules_org_enabled ON rules(org_id, enabled) WHERE enabled = true;
CREATE INDEX idx_rules_trigger_type ON rules(trigger_type) WHERE enabled = true;
CREATE INDEX idx_executions_org_id ON executions(org_id);
CREATE INDEX idx_executions_rule_id ON executions(rule_id);
CREATE INDEX idx_executions_org_started ON executions(org_id, started_at DESC);
CREATE INDEX idx_integrations_org_id ON integrations(org_id);
CREATE INDEX idx_org_members_user ON org_members(user_id);
```

## Rule YAML Specification

```yaml
# The core abstraction: trigger → condition → action
- name: vercel-cost-guard
  description: Alert when Vercel bill exceeds threshold
  trigger:
    type: schedule
    cron: "0 9 * * *"                    # Daily at 9am UTC
  condition:
    provider: vercel
    check: billing.mtd                    # Month-to-date spend
    operator: gt                          # gt, lt, eq, gte, lte, contains, matches
    value: 50
  action:
    provider: slack
    method: send_message
    params:
      channel: "#alerts"
      message: "Vercel bill hit ${{condition.result}}"

- name: pr-without-tests
  description: Comment on PRs that don't include test files
  trigger:
    type: webhook
    event: github.pull_request.opened
  condition:
    provider: github
    check: pr.files
    operator: none_match
    value: "*.test.*"
  action:
    provider: github
    method: pr_comment
    params:
      body: "This PR has no test files. Please add tests."

- name: supabase-row-limit
  description: Alert when users table exceeds threshold
  trigger:
    type: poll
    interval: "1h"
  condition:
    provider: supabase
    check: table.users.count
    operator: gt
    value: 10000
  action:
    provider: email
    method: send
    params:
      to: "{{org.owner.email}}"
      subject: "Supabase scaling alert"
      body: "Users table has {{condition.result}} rows"
```

### Supported Operators

| Operator | Description | Example |
|----------|-------------|---------|
| `gt` | Greater than | `billing.mtd gt 50` |
| `lt` | Less than | `response_time lt 200` |
| `eq` | Equals | `status eq "active"` |
| `gte` | Greater than or equal | `count gte 100` |
| `lte` | Less than or equal | `usage lte 80` |
| `contains` | String contains | `name contains "test"` |
| `not_contains` | String does not contain | `branch not_contains "wip"` |
| `matches` | Glob pattern match | `filename matches "*.test.*"` |
| `none_match` | No items match pattern | `files none_match "*.test.*"` |
| `any_match` | At least one item matches | `labels any_match "urgent"` |
| `is_empty` | Value is empty/null | `description is_empty` |
| `is_not_empty` | Value is not empty/null | `assignee is_not_empty` |

### Template Variables

Rules support Mustache-style `{{variable}}` interpolation:
- `{{condition.result}}` — the value returned by the condition check
- `{{trigger.data.*}}` — data from the trigger event (webhook payload, etc.)
- `{{org.owner.email}}` — organization owner's email
- `{{rule.name}}` — the rule's name
- `{{now}}` — current ISO timestamp

---

## Phase 1: Monorepo Setup & Core Infrastructure (Week 1)

### Overview
Bootstrap the Turborepo monorepo, set up the database schema with Drizzle ORM, configure auth (NextAuth.js), and establish the shared package with types and validation. By the end of this phase, a user can sign up, log in, and belong to an organization.

### Implementation

#### 1. Turborepo Monorepo Init
**Files**: `package.json`, `turbo.json`, `packages/*/package.json`, `apps/*/package.json`

Initialize Turborepo with three workspaces:
- `packages/shared` — shared TypeScript types, Zod validation schemas, constants
- `packages/db` — Drizzle ORM schema, migrations, database client
- `apps/web` — Next.js 14+ (App Router) with Tailwind CSS + shadcn/ui
- `apps/api` — NestJS with TypeScript strict mode

```json
// turbo.json
{
  "$schema": "https://turbo.build/schema.json",
  "globalDependencies": [".env"],
  "pipeline": {
    "build": { "dependsOn": ["^build"], "outputs": ["dist/**", ".next/**"] },
    "dev": { "cache": false, "persistent": true },
    "lint": {},
    "test": { "dependsOn": ["^build"] },
    "db:migrate": { "cache": false },
    "db:generate": { "dependsOn": ["^build"] }
  }
}
```

#### 2. Shared Package — Types & Validation
**Files**: `packages/shared/src/types/*.ts`, `packages/shared/src/validation/*.ts`

Define the core type system:

```typescript
// packages/shared/src/types/rule.ts
export interface Rule {
  id: string;
  orgId: string;
  name: string;
  description?: string;
  yamlSource: string;
  trigger: TriggerConfig;
  condition?: ConditionConfig;
  action: ActionConfig;
  enabled: boolean;
}

export interface TriggerConfig {
  type: 'schedule' | 'webhook' | 'poll';
  cron?: string;        // For schedule triggers
  event?: string;       // For webhook triggers (e.g., "github.pull_request.opened")
  interval?: string;    // For poll triggers (e.g., "1h", "30m")
}

export interface ConditionConfig {
  provider: string;
  check: string;        // Dot-notation path (e.g., "billing.mtd")
  operator: Operator;
  value?: string | number | boolean;  // Optional — is_empty/is_not_empty don't need a value
}

export type Operator =
  | 'gt' | 'lt' | 'eq' | 'gte' | 'lte'
  | 'contains' | 'not_contains' | 'matches'
  | 'none_match' | 'any_match'
  | 'is_empty' | 'is_not_empty';

export interface ActionConfig {
  provider: string;
  method: string;
  params: Record<string, unknown>;
}
```

```typescript
// packages/shared/src/validation/rule-schema.ts
import { z } from 'zod';

export const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('schedule'), cron: z.string() }),
  z.object({ type: z.literal('webhook'), event: z.string() }),
  z.object({ type: z.literal('poll'), interval: z.string().regex(/^\d+[mhd]$/).refine(
    (val) => parseIntervalMinutes(val) >= 1,
    { message: 'Poll interval must be at least 1 minute' }
  ) }),
]);

export const conditionSchema = z.object({
  provider: z.string(),
  check: z.string(),
  operator: z.enum([
    'gt', 'lt', 'eq', 'gte', 'lte',
    'contains', 'not_contains', 'matches',
    'none_match', 'any_match',
    'is_empty', 'is_not_empty',
  ]),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
});

export const actionSchema = z.object({
  provider: z.string(),
  method: z.string(),
  params: z.record(z.unknown()),
});

export const ruleSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
  trigger: triggerSchema,
  condition: conditionSchema.optional(),
  action: actionSchema,
});
```

```typescript
// packages/shared/src/constants/limits.ts
export const PLAN_LIMITS = {
  free:     { maxRules: 5,    maxExecutionsPerDay: 100,   integrations: 2,  minPollIntervalMin: 15 },
  pro:      { maxRules: 50,   maxExecutionsPerDay: 5000,  integrations: 10, minPollIntervalMin: 5  },
  team:     { maxRules: -1,   maxExecutionsPerDay: 25000, integrations: -1, minPollIntervalMin: 1  },
  business: { maxRules: -1,   maxExecutionsPerDay: -1,    integrations: -1, minPollIntervalMin: 1  },
} as const;
// -1 means unlimited; minPollIntervalMin is in minutes

// Interval parsing utilities (used by Zod validation and scheduler)
const INTERVAL_MULTIPLIERS = { m: 1, h: 60, d: 1440 } as const;

export function parseIntervalMinutes(interval: string): number {
  const match = interval.match(/^(\d+)([mhd])$/);
  if (!match) throw new Error(`Invalid interval: ${interval}`);
  const [, amount, unit] = match;
  return parseInt(amount, 10) * INTERVAL_MULTIPLIERS[unit as keyof typeof INTERVAL_MULTIPLIERS];
}

export function parseIntervalMs(interval: string): number {
  return parseIntervalMinutes(interval) * 60 * 1000;
}
// "1m" → 60_000ms, "1h" → 3_600_000ms, "1d" → 86_400_000ms
// "0m" → 0 (caught by Zod refine: minimum 1 minute)
// "999d" → 1_438_560 minutes (valid but caught by plan's minPollIntervalMin)
```

#### 3. Database Package — Drizzle Schema & Migrations
**Files**: `packages/db/src/schema/*.ts`, `packages/db/drizzle.config.ts`

Implement the full database schema from the Database Schema section above using Drizzle ORM. Run `drizzle-kit generate` and `drizzle-kit migrate` to create the initial migration.

#### 4. Auth Setup — NextAuth.js
**Files**: `apps/web/src/app/api/auth/[...nextauth]/route.ts`, `apps/web/src/lib/auth.ts`

Configure NextAuth.js with:
- **Credentials provider**: email/password with bcrypt hashing
- **GitHub OAuth provider**: using `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`
- **Drizzle adapter**: store sessions/accounts in PostgreSQL
- **JWT strategy**: for API calls from dashboard to NestJS backend
- On first sign-up, auto-create an organization for the user (personal workspace)

**Auth Token Flow (NextAuth → NestJS):**

NextAuth and NestJS share a JWT secret via the `NEXTAUTH_SECRET` environment variable. NextAuth's `jwt` callback embeds custom claims into the token:

```typescript
// apps/web/src/lib/auth.ts — NextAuth config
callbacks: {
  async jwt({ token, user }) {
    if (user) {
      token.userId = user.id;
      token.orgId = user.defaultOrgId;  // Set during sign-up
      token.orgRole = user.orgRole;     // 'owner' | 'admin' | 'member'
    }
    return token;
  },
  async session({ session, token }) {
    session.user.id = token.userId;
    session.user.orgId = token.orgId;
    session.user.orgRole = token.orgRole;
    return session;
  },
}
```

The frontend sends the JWT as `Authorization: Bearer <token>` on every API call to NestJS. NestJS verifies the token using the same `NEXTAUTH_SECRET` and extracts `orgId` in the `OrgGuard`.

#### 5. NestJS API Scaffold
**Files**: `apps/api/src/main.ts`, `apps/api/src/app.module.ts`, `apps/api/src/modules/auth/*`

Bootstrap NestJS with:
- CORS configured for the Vercel frontend domain
- JWT validation guard (verifies tokens from NextAuth using shared `NEXTAUTH_SECRET`)
- `OrgGuard` — extracts `orgId` from JWT claims and injects it into every request, ensuring tenant isolation at the guard level
- Health check endpoint (`GET /health`)

### Tests (TDD)

#### Unit Tests
- `packages/shared`: Zod schema validation — valid rules pass, invalid rules rejected (bad cron, missing fields, unknown operators)
- `packages/db`: Schema exports are well-formed, migration files generated
- `apps/api/auth`: JWT guard rejects expired/malformed tokens, OrgGuard correctly extracts and enforces `org_id`

#### Integration Tests
- Auth flow: sign up with email → verify user created in DB → login → receive valid JWT
- GitHub OAuth: mock OAuth callback → verify user + org created
- Tenant isolation: user A cannot access user B's organization (403)

### Success Criteria

#### Automated Verification
- [ ] `turbo build` succeeds across all packages and apps
- [ ] `turbo lint` passes with zero warnings
- [ ] `turbo test` — all unit and integration tests pass
- [ ] Database migrations run successfully against a fresh PostgreSQL instance
- [ ] `packages/shared` types are importable from both `apps/web` and `apps/api`

#### Manual Verification
- [ ] User can sign up with email/password at `/signup`
- [ ] User can log in with GitHub OAuth
- [ ] After sign-up, user has a default organization
- [ ] API returns 401 for unauthenticated requests
- [ ] API returns 403 when accessing another org's resources

---

## Phase 2: Rule Engine Core (Week 2)

### Overview
Build the heart of TinyOps: the rule engine that parses YAML, registers triggers, evaluates conditions, and executes actions. This phase delivers a working engine that can run rules end-to-end with timeout-enforced execution, but with mock/stub integrations (real integrations come in Phase 3).

### Implementation

#### 1. YAML Parser Service
**File**: `apps/api/src/modules/rules/rule-parser.service.ts`

Parses YAML rule definitions into validated `Rule` objects:
- Accept raw YAML string
- Parse with `js-yaml`
- Validate against Zod `ruleSchema` from `packages/shared`
- Return typed `Rule` object or structured validation errors
- Support single rule or array of rules in one YAML file

#### 2. Rule CRUD API
**Files**: `apps/api/src/modules/rules/rules.controller.ts`, `rules.service.ts`

REST endpoints (all scoped to `org_id` via `OrgGuard`):

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/rules` | Create rule (accepts YAML body or JSON) |
| `GET` | `/api/rules` | List rules for org (paginated) |
| `GET` | `/api/rules/:id` | Get single rule |
| `PUT` | `/api/rules/:id` | Update rule (YAML or JSON) |
| `DELETE` | `/api/rules/:id` | Delete rule |
| `POST` | `/api/rules/:id/toggle` | Enable/disable rule |
| `POST` | `/api/rules/:id/test` | Dry-run rule (execute without side effects) |

On create/update:
1. Parse YAML → validate → store both `yaml_source` and `parsed_rule` (JSONB)
2. Enforce plan rule limits (`PLAN_LIMITS[org.plan].maxRules`)
3. Register/update trigger in scheduler (Phase 2.4)

#### 3. Trigger System
**File**: `apps/api/src/modules/engine/trigger.service.ts`

Three trigger types, all managed through BullMQ:

**Schedule triggers:**
- Register a BullMQ repeatable job with the rule's cron expression
- On job fire → invoke executor with rule ID

**Webhook triggers:**
- Generate a unique webhook URL per rule: `POST /api/webhooks/:ruleId/:secret`
- On webhook hit → validate secret → enqueue BullMQ job with webhook payload

**Poll triggers:**
- Register a BullMQ repeatable job at the poll interval (e.g., every 1h)
- On job fire → fetch data from integration provider → invoke executor

```typescript
// apps/api/src/modules/scheduler/scheduler.service.ts
@Injectable()
export class SchedulerService {
  constructor(@InjectQueue('rules') private rulesQueue: Queue) {}

  // On create: pass oldRule = null. On update: pass the DB record BEFORE the update.
  async registerRule(rule: Rule, oldRule?: Rule | null): Promise<void> {
    // Remove the OLD job first (using old trigger config, not new)
    await this.removeRuleJob(oldRule ?? rule);

    if (rule.trigger.type === 'schedule') {
      await this.rulesQueue.add('execute', { ruleId: rule.id }, {
        repeat: { pattern: rule.trigger.cron, key: `rule:${rule.id}` },
      });
    } else if (rule.trigger.type === 'poll') {
      const intervalMs = parseIntervalMs(rule.trigger.interval);
      await this.rulesQueue.add('execute', { ruleId: rule.id }, {
        repeat: { every: intervalMs, key: `rule:${rule.id}` },
      });
    }
    // Webhook triggers don't need scheduled jobs
  }

  async removeRuleJob(rule: Rule): Promise<void> {
    // BullMQ requires the job name + exact repeat options to identify a repeatable job.
    // On update, this MUST be called with the OLD rule's trigger config, not the new one.
    if (rule.trigger.type === 'schedule') {
      await this.rulesQueue.removeRepeatable('execute', {
        pattern: rule.trigger.cron, key: `rule:${rule.id}`,
      });
    } else if (rule.trigger.type === 'poll') {
      await this.rulesQueue.removeRepeatable('execute', {
        every: parseIntervalMs(rule.trigger.interval), key: `rule:${rule.id}`,
      });
    }
  }
}
```

**Rule update flow in `rules.service.ts`:** On `PUT /api/rules/:id`, the service must:
1. Fetch the existing rule from DB (old trigger config)
2. Validate and parse the new YAML
3. Call `schedulerService.registerRule(newRule, oldRule)` — passes OLD config for removal
4. Update the DB record

#### 4. Condition Evaluator
**File**: `apps/api/src/modules/engine/condition.service.ts`

Evaluates condition expressions against data fetched from integration providers:

```typescript
@Injectable()
export class ConditionService {
  evaluate(condition: ConditionConfig, data: unknown): ConditionResult {
    const value = getNestedValue(data, condition.check);
    const result = this.compare(value, condition.operator, condition.value);
    return { passed: result, actualValue: value };
  }

  private compare(actual: unknown, operator: Operator, expected: unknown): boolean {
    switch (operator) {
      case 'gt':  return Number(actual) > Number(expected);
      case 'lt':  return Number(actual) < Number(expected);
      case 'eq':  return this.looseEqual(actual, expected);
      // ... all operators
    }
  }

  private looseEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a === 'number' || typeof b === 'number') {
      return Number(a) === Number(b);
    }
    return String(a) === String(b);
  }
}
```

#### 5. Action Executor
**File**: `apps/api/src/modules/engine/action.service.ts`

Executes the action by calling the appropriate integration provider. In this phase, uses mock providers; real ones are wired in Phase 3.

- Resolve `{{template}}` variables in action params
- Call `provider.executeAction(method, resolvedParams)`
- Return action result or error

#### 6. Timeout-Enforced Execution Service
**File**: `apps/api/src/modules/engine/execution-guard.service.ts`

Wraps rule execution with timeout enforcement and error isolation. V1 rules are declarative only (no custom code) — the primary risk is hanging HTTP calls to integration APIs, not arbitrary code execution.

- **Timeout enforcement**: abort execution after 30 seconds (configurable per plan)
- **Per-provider HTTP timeouts**: each integration provider sets a 10-second timeout on its API calls via `fetch`/`AbortController`
- **Error isolation**: a failing rule never crashes the worker — all errors are caught, wrapped, and logged
- **Future**: if custom code execution is added, upgrade to `worker_threads` with resource limits or `isolated-vm`

```typescript
@Injectable()
export class ExecutionGuardService {
  async execute(fn: () => Promise<ExecutionResult>, options: ExecutionGuardOptions): Promise<ExecutionResult> {
    const timeout = options.timeoutMs ?? 30_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          controller.signal.addEventListener('abort', () =>
            reject(new TimeoutError(`Rule execution exceeded ${timeout}ms`))
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
```

#### 7. Execution Orchestrator
**File**: `apps/api/src/modules/engine/executor.service.ts`

The main execution pipeline:

```
Trigger fires → Load rule → Check if enabled → Resolve condition data
  → Evaluate condition → If passed, execute action → Log execution
```

**Critical data flow distinction:**
- **Webhook triggers**: condition evaluates against the webhook payload (e.g., GitHub sends the PR data including files, labels, etc.)
- **Schedule/poll triggers**: condition data is fetched from the integration provider API (e.g., poll Vercel billing API for MTD spend)

```typescript
@Injectable()
export class ExecutorService {
  async executeRule(ruleId: string, triggerData?: unknown): Promise<void> {
    const rule = await this.rulesService.findById(ruleId);
    if (!rule || !rule.enabled) return;

    const execution = await this.executionsService.create(rule);
    const org = await this.organizationsService.findWithOwner(rule.orgId);

    try {
      await this.executionGuardService.execute(async () => {
        // 1. Resolve condition data based on trigger type
        let conditionData: unknown = triggerData;
        if (rule.condition && rule.trigger.type !== 'webhook') {
          // Schedule/poll: fetch fresh data from provider API
          conditionData = await this.integrationService.fetchData(
            rule.orgId, rule.condition.provider, rule.condition.check
          );
        }
        // Webhook: conditionData = triggerData (the webhook payload already has everything)

        // 2. Evaluate condition
        if (rule.condition) {
          const condResult = this.conditionService.evaluate(rule.condition, conditionData);
          if (!condResult.passed) {
            await this.executionsService.complete(execution.id, 'skipped', { conditionResult: condResult });
            return;
          }
        }

        // 3. Execute action with full template context
        const templateContext = {
          condition: { result: conditionData },
          trigger: { data: triggerData },
          org: { owner: { email: org.owner.email } },
          rule: { name: rule.name },
          now: new Date().toISOString(),
        };
        const resolvedParams = this.resolveTemplates(rule.action.params, templateContext);
        const actionResult = await this.integrationService.executeAction(
          rule.orgId, rule.action.provider, rule.action.method, resolvedParams
        );

        await this.executionsService.complete(execution.id, 'success', { actionResult });
      }, { timeoutMs: 30_000 });
    } catch (error) {
      if (error instanceof TimeoutError) {
        await this.executionsService.complete(execution.id, 'timeout', { error: error.message });
      } else {
        await this.executionsService.complete(execution.id, 'failure', { error: String(error) });
      }
    }
  }
}
```

**Late-write guard in `executionsService.complete()`:** To prevent a timed-out function from later overwriting the status (the inner Promise continues running after `Promise.race` rejects), `complete()` must check `completed_at IS NULL` before writing:

```typescript
async complete(id: string, status: string, data: Partial<Execution>): Promise<void> {
  const result = await db.update(executions)
    .set({ status, ...data, completed_at: new Date() })
    .where(and(eq(executions.id, id), isNull(executions.completed_at)));
  // If rowCount === 0, the execution was already completed (e.g., by timeout handler) — no-op
}
```

#### 8. Execution Log Service
**Files**: `apps/api/src/modules/executions/executions.service.ts`, `executions.controller.ts`

Store every rule execution in the `executions` table:
- `POST` internally by executor (not exposed via API for creation)
- `GET /api/executions` — list executions for org (paginated, filterable by rule, status, date range)
- `GET /api/executions/:id` — get execution detail

#### 9. BullMQ Worker
**File**: `apps/api/src/workers/rule-executor.worker.ts`

BullMQ worker that processes the `rules` queue:

```typescript
const worker = new Worker('rules', async (job) => {
  const { ruleId, triggerData } = job.data;
  await executorService.executeRule(ruleId, triggerData);
}, {
  connection: redisConnection,
  concurrency: 10,
  limiter: { max: 100, duration: 60_000 },  // Rate limit: 100 executions/min
});
```

#### 10. Stale Execution Cleanup Job
**File**: `apps/api/src/workers/stale-execution-cleanup.worker.ts`

If a worker crashes mid-execution, the execution record is stuck as `'running'` forever. A periodic BullMQ job (every 5 minutes) finds and resolves these orphans:

```typescript
// Step 1: Register the repeatable job during API/worker bootstrap
const cleanupQueue = new Queue('cleanup', { connection: redisConnection });
await cleanupQueue.add('stale-check', {}, {
  repeat: { every: 5 * 60 * 1000 },  // Every 5 minutes
});

// Step 2: Worker that processes the cleanup jobs
const cleanupWorker = new Worker('cleanup', async () => {
  const staleThreshold = new Date(Date.now() - 5 * 60 * 1000); // 5 min ago
  await executionsService.markStaleAsTimeout(staleThreshold);
}, {
  connection: redisConnection,
});

// In ExecutionsService:
async markStaleAsTimeout(threshold: Date): Promise<number> {
  const result = await db.update(executions)
    .set({ status: 'timeout', completed_at: new Date(), error: 'Worker crashed or timed out' })
    .where(and(
      eq(executions.status, 'running'),
      lt(executions.started_at, threshold),
      isNull(executions.completed_at)  // Respect the late-write guard
    ));
  return result.rowCount;
}
```

#### 11. Webhook Idempotency
**File**: `apps/api/src/workers/webhook-processor.worker.ts`

Before enqueuing a webhook-triggered execution, generate an idempotency key from `ruleId + deliveryId` (GitHub sends `X-GitHub-Delivery`). The `idempotency_key` column has a UNIQUE constraint — if a duplicate exists, skip the execution:

```typescript
const idempotencyKey = `${ruleId}:${deliveryId}`;
const existing = await executionsService.findByIdempotencyKey(idempotencyKey);
if (existing) return; // Duplicate delivery, skip
await executionsService.create(rule, { idempotencyKey });
```

#### 12. Poll Interval Enforcement
**File**: `apps/api/src/modules/rules/rules.service.ts`

On rule creation/update, validate the poll interval against the org's plan limit:

```typescript
if (rule.trigger.type === 'poll') {
  const intervalMin = parseIntervalMinutes(rule.trigger.interval);
  const minAllowed = PLAN_LIMITS[org.plan].minPollIntervalMin;
  if (intervalMin < minAllowed) {
    throw new BadRequestException(
      `Minimum poll interval for ${org.plan} plan is ${minAllowed} minutes. Upgrade for faster polling.`
    );
  }
}
```

### Tests (TDD)

#### Unit Tests
- `rule-parser.service`: valid YAML parses correctly; invalid YAML returns structured errors; multi-rule YAML works
- `condition.service`: each operator tested with edge cases (nulls, type coercion, empty arrays)
- `action.service`: template variables resolve correctly; unresolved variables handled gracefully
- `execution-guard.service`: timeout fires and aborts execution; errors are caught and wrapped; per-provider HTTP timeout works
- `executor.service`: full pipeline — trigger → condition pass → action; condition fail → skipped; disabled rule → no-op; webhook trigger uses payload for condition (not fetchData); schedule trigger calls fetchData; TimeoutError caught and marks execution as `'timeout'` immediately; late-write guard prevents overwrite after timeout
- `scheduler.service`: registerRule with oldRule removes old cron job before adding new one; changing cron from "0 9 * * *" to "0 10 * * *" doesn't leave orphaned job
- `template resolution`: `{{org.owner.email}}`, `{{rule.name}}`, `{{now}}`, `{{condition.result}}`, `{{trigger.data.*}}` all resolve correctly
- `parseIntervalMinutes`: "1m"→1, "1h"→60, "1d"→1440; invalid strings throw; "0m"→0

- `stale-execution-cleanup`: marks `'running'` records older than 5 min as `'timeout'`; ignores recent `'running'` records; respects completed_at IS NULL guard
- `webhook idempotency`: duplicate idempotency key skips execution; unique key creates new execution
- `poll interval enforcement`: rejects intervals below plan minimum; accepts intervals at or above minimum
- `rule-validator`: rejects `pr.*` checks with schedule/poll triggers; allows `pr.*` with webhook triggers

#### Integration Tests
- Create rule via API → verify stored in DB with both `yaml_source` and `parsed_rule`
- Create schedule rule → verify BullMQ repeatable job registered
- Update schedule rule cron → old job removed, new job registered, only new cron fires
- Webhook-triggered PR check rule: simulated `pull_request.opened` with files payload → condition evaluates against payload → action fires
- Schedule-triggered Vercel billing rule: scheduler fires → fetchData called → condition evaluates → Slack action fires
- Trigger webhook endpoint → verify execution logged
- Trigger same webhook twice with same delivery ID → only one execution created
- Rule execution timeout → execution marked 'timeout' immediately (not after 5-min cleanup)
- Rule limit enforcement: free plan user creating 6th rule gets 403
- Poll interval enforcement: free plan user creating rule with `"1m"` poll gets 400
- Rule validator: creating rule with `pr.files` check + poll trigger returns 400

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass (parser, condition, action, execution-guard, executor)
- [ ] All integration tests pass (API CRUD, scheduler, webhook, execution logging)
- [ ] `turbo build` succeeds
- [ ] `turbo lint` passes

#### Manual Verification
- [ ] Create a rule via `POST /api/rules` with YAML body → verify in DB
- [ ] Trigger a schedule rule → see execution log appear
- [ ] Hit webhook URL → see execution log with trigger data
- [ ] Update a schedule rule's cron → only new schedule fires, old one stops
- [ ] Disabled rule does not fire
- [ ] Rule exceeding 30s timeout is logged as `timeout` immediately (not after 5-min delay)
- [ ] Rule using `{{org.owner.email}}` template → resolves to actual email in action params

---

## Phase 3: Integration Providers (Weeks 3-4)

### Overview
Build the 5 launch integrations: GitHub, Vercel, Supabase, Slack, and Email. Each provider implements a standard interface for fetching data (conditions) and executing actions.

### Implementation

#### 1. Provider Interface
**File**: `apps/api/src/modules/integrations/base.provider.ts`

```typescript
export abstract class BaseProvider {
  abstract readonly name: string;
  abstract readonly checks: ProviderCheck[];    // Available condition checks
  abstract readonly actions: ProviderAction[];  // Available actions

  abstract fetchData(credentials: IntegrationCredentials, check: string): Promise<unknown>;
  abstract executeAction(credentials: IntegrationCredentials, method: string, params: Record<string, unknown>): Promise<ActionResult>;
  abstract validateCredentials(credentials: IntegrationCredentials): Promise<boolean>;
}

export interface ProviderCheck {
  name: string;           // e.g., "billing.mtd"
  description: string;    // e.g., "Month-to-date billing amount in USD"
  returnType: 'number' | 'string' | 'boolean' | 'array';
}

export interface ProviderAction {
  name: string;           // e.g., "send_message"
  description: string;
  params: ActionParam[];  // Required/optional params
}
```

#### 2. Integration Connection Flow
**Files**: `apps/api/src/modules/integrations/integrations.controller.ts`, `integrations.service.ts`

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/integrations` | List connected integrations for org |
| `POST` | `/api/integrations/:provider/connect` | Start OAuth flow or save API key |
| `POST` | `/api/integrations/:provider/disconnect` | Disconnect integration (auto-disables dependent rules, notifies user) |
| `GET` | `/api/integrations/:provider/checks` | List available checks for provider |
| `GET` | `/api/integrations/:provider/actions` | List available actions for provider |

Credentials are encrypted at rest using AES-256-GCM before storing in the `credentials` JSONB column.

**Integration disconnect handling:** When a user disconnects an integration, the service must:
1. Find all enabled rules that reference this provider (in `condition_config` or `action_config`)
2. Disable those rules (`enabled = false`)
3. Return the list of disabled rules in the API response so the frontend can show a confirmation dialog: "Disconnecting Vercel will disable 3 rules: [list]. Continue?"

#### 3. GitHub Provider
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`

**Connection:** GitHub App installation (preferred) or Personal Access Token

**Checks:**
| Check | Description | Return Type | Trigger Compatibility |
|-------|-------------|-------------|----------------------|
| `pr.files` | Files changed in a PR | `array` | Webhook only (needs PR context from payload) |
| `pr.labels` | Labels on a PR | `array` | Webhook only |
| `pr.review_status` | Review approval status | `string` | Webhook only |
| `repo.open_issues` | Count of open issues | `number` | All triggers |
| `repo.open_prs` | Count of open PRs | `number` | All triggers |
| `actions.status` | Latest workflow run status | `string` | All triggers |

PR-scoped checks (`pr.*`) require context from the webhook payload — they cannot be used with schedule or poll triggers. The rule validator rejects this combination at creation time.

**Actions:**
| Action | Description | Params |
|--------|-------------|--------|
| `pr_comment` | Post a comment on a PR | `body` |
| `create_issue` | Create a new issue | `title`, `body`, `labels` |
| `add_label` | Add label to issue/PR | `label` |

**Webhook events:** `pull_request.opened`, `pull_request.closed`, `push`, `issues.opened`, `workflow_run.completed`

#### 4. Vercel Provider
**File**: `apps/api/src/modules/integrations/providers/vercel.provider.ts`

**Connection:** Vercel API token (from Account Settings → Tokens)

**Checks:**
| Check | Description | Return Type |
|-------|-------------|-------------|
| `billing.mtd` | Month-to-date spend in USD | `number` |
| `billing.projected` | Projected monthly spend | `number` |
| `deployment.status` | Latest deployment status | `string` |
| `deployment.domain` | Latest deployment URL | `string` |
| `usage.bandwidth` | Bandwidth usage in GB | `number` |
| `usage.serverless_invocations` | Serverless function invocations | `number` |

**Actions:**
| Action | Description | Params |
|--------|-------------|--------|
| `redeploy` | Trigger a redeployment | `project` (optional) |
| `rollback` | Rollback to previous deployment | `project` |

No webhook events for v1 — Vercel checks are polling-based.

#### 5. Supabase Provider
**File**: `apps/api/src/modules/integrations/providers/supabase.provider.ts`

**Connection:** Supabase project URL + service role key

**Checks:**
| Check | Description | Return Type |
|-------|-------------|-------------|
| `table.{name}.count` | Row count of a table | `number` |
| `db.size` | Database size in MB | `number` |
| `auth.users_count` | Total auth users | `number` |
| `storage.usage` | Storage usage in MB | `number` |
| `edge_functions.invocations` | Edge function invocation count | `number` |

**Actions:** None for v1. Supabase is a data source (conditions) only, not an action target. `run_query` was considered but removed — the service role key has full write access, and there's no safe way to enforce read-only without a dedicated read-only database role. Revisit post-launch if users request it.

No webhook events for v1 — Supabase checks are polling-based.

#### 6. Slack Provider
**File**: `apps/api/src/modules/integrations/providers/slack.provider.ts`

**Connection:** Slack App OAuth (bot token with `chat:write`, `channels:read`)

**Checks:**
| Check | Description | Return Type |
|-------|-------------|-------------|
| `channel.member_count` | Members in a channel | `number` |

**Actions:**
| Action | Description | Params |
|--------|-------------|--------|
| `send_message` | Post message to channel | `channel`, `message` |
| `send_dm` | Send direct message | `user`, `message` |
| `upload_file` | Upload file to channel | `channel`, `content`, `filename` |

Slack is primarily used as an action target (notifications), not a trigger source.

#### 7. Email Provider
**File**: `apps/api/src/modules/integrations/providers/email.provider.ts`

**Connection:** Built-in (no user credentials needed). Uses transactional email service (Resend or AWS SES).

**Checks:** None (email is action-only).

**Actions:**
| Action | Description | Params |
|--------|-------------|--------|
| `send` | Send email | `to`, `subject`, `body` |

### Tests (TDD)

#### Unit Tests
- Each provider: mock API responses → verify `fetchData` returns correct types; verify `executeAction` calls correct endpoint
- Credential encryption: encrypt → decrypt round-trip; invalid key fails
- Template resolution in action params with real provider data

#### Integration Tests
- GitHub webhook ingestion: simulated `pull_request.opened` → rule fires → execution logged
- Full pipeline: schedule trigger → Vercel `billing.mtd` check (mocked) → Slack notification
- Integration connection: POST credentials → verify encrypted in DB → verify provider can fetch data

### Success Criteria

#### Automated Verification
- [ ] All 5 provider unit test suites pass
- [ ] Integration tests pass for webhook → condition → action pipeline
- [ ] Credential encryption/decryption tests pass
- [ ] `turbo test` passes across all packages

#### Manual Verification
- [ ] Connect GitHub via OAuth → list repos
- [ ] Connect Vercel via API token → fetch billing data
- [ ] Connect Supabase → query table row count
- [ ] Connect Slack via OAuth → send test message to a channel
- [ ] Send a test email via the email provider
- [ ] End-to-end: create a rule that monitors Vercel billing and sends a Slack message → trigger it → see the message arrive in Slack

---

## Phase 4: Dashboard — Rule Management & Visual Builder (Week 5)

### Overview
Build the Next.js dashboard where users manage rules, connect integrations, and view execution history. This includes both the YAML editor and the visual rule builder.

### Implementation

#### 1. Dashboard Layout
**Files**: `apps/web/src/app/(dashboard)/layout.tsx`, `components/dashboard/sidebar.tsx`, `components/dashboard/header.tsx`

Sidebar navigation:
- **Rules** — list, create, edit rules
- **Logs** — execution history
- **Integrations** — manage connected services
- **Settings** — account, team, billing

Use shadcn/ui for all components. Clean, minimal design — consistent with the "simple" brand.

#### 2. Rules List Page
**File**: `apps/web/src/app/(dashboard)/rules/page.tsx`

Table showing all rules for the org:
- Name, trigger type (badge: schedule/webhook/poll), enabled toggle, last run, status
- Quick actions: enable/disable, edit, delete, test run
- Search/filter by name, trigger type, status
- "New Rule" button → leads to rule builder

#### 3. Visual Rule Builder
**Files**: `apps/web/src/app/(dashboard)/rules/new/page.tsx`, `components/rule-builder/*.tsx`

A three-step form (not drag-and-drop — keep it simple):

**Step 1: Trigger**
- Select trigger type: Schedule / Webhook / Poll
- Schedule: cron builder UI (presets: "Every hour", "Daily at 9am", "Weekly Monday 9am" + custom cron input)
- Webhook: auto-generated URL shown after creation
- Poll: interval selector (5m, 15m, 30m, 1h, 6h, 12h, 24h)

**Step 2: Condition (optional)**
- Select provider (from connected integrations)
- Select check (dropdown populated from provider's available checks)
- Select operator (dropdown filtered to valid operators for the check's return type)
- Enter comparison value
- "Test Condition" button — dry-run the condition and show current value

**Step 3: Action**
- Select provider (from connected integrations)
- Select action method (dropdown from provider's available actions)
- Fill in params (dynamic form generated from action's param definitions)
- Template variable autocomplete in text fields (`{{condition.result}}`, etc.)

**YAML Toggle:**
At any point, user can toggle to a YAML editor (Monaco Editor) that shows the equivalent YAML. Edits in YAML sync back to the visual builder and vice versa. Two-way sync.

```typescript
// components/rule-builder/yaml-editor.tsx
// Monaco Editor with YAML syntax highlighting
// On change: parse YAML → validate → update visual builder state
// On visual builder change: serialize state → update YAML
```

#### 4. Rule Detail / Edit Page
**File**: `apps/web/src/app/(dashboard)/rules/[id]/page.tsx`

Same visual builder as create, pre-populated with existing rule data. Plus:
- Execution history for this specific rule (last 50 runs)
- "Test Run" button — execute rule immediately, show result inline
- Enable/disable toggle
- Delete with confirmation

#### 5. API Client
**File**: `apps/web/src/lib/api-client.ts`

Typed API client using `fetch` with:
- Automatic JWT token attachment from NextAuth session
- Request/response typing from `packages/shared` types
- Error handling with user-friendly messages

```typescript
class ApiClient {
  async getRules(): Promise<Rule[]> { ... }
  async createRule(yaml: string): Promise<Rule> { ... }
  async updateRule(id: string, yaml: string): Promise<Rule> { ... }
  async deleteRule(id: string): Promise<void> { ... }
  async toggleRule(id: string): Promise<Rule> { ... }
  async testRule(id: string): Promise<ExecutionResult> { ... }
  async getExecutions(filters?: ExecutionFilters): Promise<PaginatedResponse<Execution>> { ... }
  async getIntegrations(): Promise<Integration[]> { ... }
  async connectIntegration(provider: string, credentials: unknown): Promise<Integration> { ... }
}
```

### Tests (TDD)

#### Unit Tests
- Visual builder state management: adding trigger/condition/action updates state correctly
- YAML ↔ visual builder two-way sync: edit YAML → visual updates; edit visual → YAML updates
- API client: mock fetch → verify correct endpoints called with correct headers

#### Integration Tests
- Create rule via visual builder → verify API called with correct YAML
- Load existing rule → verify visual builder pre-populated correctly
- Toggle rule enabled → verify API called → UI updates

### Success Criteria

#### Automated Verification
- [ ] All component unit tests pass
- [ ] API client tests pass
- [ ] YAML ↔ visual builder sync tests pass
- [ ] `next build` succeeds with no type errors

#### Manual Verification
- [ ] Create a rule using the visual builder → see it in rules list
- [ ] Edit the same rule in YAML mode → changes reflected in visual mode
- [ ] Delete a rule → removed from list
- [ ] Toggle rule enabled/disabled → badge updates
- [ ] "Test Run" button shows execution result inline
- [ ] Rule builder shows only connected integrations in provider dropdowns

---

## Phase 5: Dashboard — Execution Logs & Integrations UI (Week 6)

### Overview
Complete the dashboard with execution log viewer and integration management pages. Add real-time-ish log updates (polling) and the integration connection flows.

### Implementation

#### 1. Execution Logs Page
**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`

Table of execution logs (paginated, newest first):
- Columns: Rule name, Status (badge: success/failure/skipped/timeout), Duration, Triggered at
- Click row → expand to show: trigger data, condition result, action result, error (if any)
- Filters: by rule, by status, by date range
- Auto-refresh every 30 seconds (polling, not WebSocket)
- Export to CSV button

```typescript
// Log detail expanded row
interface ExecutionDetail {
  triggerData: unknown;       // What triggered the run
  conditionResult: {
    passed: boolean;
    actualValue: unknown;     // "Vercel billing was $47.20"
  } | null;
  actionResult: unknown;      // "Slack message sent to #alerts"
  error: string | null;
  durationMs: number;
}
```

#### 2. Integrations Management Page
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`

Grid of integration cards (5 providers):
- Each card shows: provider logo, name, connection status, "Connect" / "Disconnect" button
- Connected integrations show: last synced, available checks/actions count

**Connection flows:**
- **GitHub**: "Connect" → OAuth redirect → callback → store tokens
- **Vercel**: "Connect" → modal → paste API token → validate → save
- **Supabase**: "Connect" → modal → paste project URL + service role key → validate → save
- **Slack**: "Connect" → OAuth redirect → callback → store bot token
- **Email**: Auto-connected (built-in), no user action needed

#### 3. Settings Page
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`

Tabs:
- **Profile**: name, email, avatar, change password
- **Team**: invite members (Team/Business plans), manage roles
- **Billing**: current plan, usage (rules used / limit, executions today / limit), "Upgrade" button (links to Stripe checkout in Phase 6)
- **API**: show webhook base URL, regenerate webhook secrets
- **Danger Zone**: delete account, leave organization

### Tests (TDD)

#### Unit Tests
- Execution log table: renders rows correctly; filters work; pagination works
- Integration cards: show correct status; connection flows trigger correct API calls
- Settings forms: validate input; submit calls correct API endpoints

#### Integration Tests
- View execution logs → verify data matches API response
- Connect GitHub integration via OAuth mock → verify integration appears as connected
- Disconnect integration with active dependent rules → verify integration removed AND dependent rules auto-disabled

### Success Criteria

#### Automated Verification
- [ ] All component tests pass
- [ ] `next build` succeeds
- [ ] No accessibility warnings (a11y lint)

#### Manual Verification
- [ ] Execution logs page shows real executions with correct data
- [ ] Click a log row → see full execution detail (trigger data, condition, action result)
- [ ] Filter logs by status and rule → correct results
- [ ] Connect GitHub via OAuth → shows as connected
- [ ] Connect Vercel via API token → validates and shows as connected
- [ ] Disconnect an integration with dependent rules → confirmation dialog shows affected rules → rules auto-disabled after confirmation
- [ ] Settings page shows current plan and usage stats

---

## Phase 6: Billing & Stripe Integration (Week 7)

### Overview
Implement the billing system with Stripe: plan management, checkout, customer portal, and webhook handling for subscription events. Enforce plan limits throughout the app.

### Implementation

#### 1. Stripe Setup
**Files**: `apps/api/src/modules/billing/billing.service.ts`, `billing.controller.ts`

Create Stripe products and prices for each plan:

| Plan | Monthly Price | Annual Price | Features |
|------|-------------|-------------|----------|
| Free | No Stripe object needed | — | 5 rules, 100 executions/day, 2 integrations |
| Pro | `price_pro_monthly` = $19/mo | `price_pro_annual` = $190/yr (2 months free) | 50 rules, 5K executions/day, 10 integrations |
| Team | `price_team_monthly` = $49/mo | `price_team_annual` = $490/yr (2 months free) | Unlimited rules, 25K executions/day, unlimited integrations |
| Business | `price_business_monthly` = $99/mo | `price_business_annual` = $990/yr (2 months free) | Unlimited everything, SSO (future), priority support |

#### 2. Checkout & Portal
**Files**: `apps/api/src/modules/billing/billing.controller.ts`

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/billing/checkout` | Create Stripe Checkout session → return URL |
| `POST` | `/api/billing/portal` | Create Stripe Customer Portal session → return URL |
| `GET` | `/api/billing/usage` | Return current usage vs. plan limits |

Checkout flow:
1. User clicks "Upgrade to Pro" on settings page
2. Frontend calls `POST /api/billing/checkout` with `planId`
3. Backend creates Stripe Checkout session with `org_id` in metadata
4. Frontend redirects to Stripe Checkout
5. Stripe webhook fires on success → backend updates org's plan

#### 3. Stripe Webhook Handler
**File**: `apps/api/src/modules/billing/stripe-webhook.service.ts`

Stripe webhooks are handled entirely in NestJS (not Next.js) since all billing logic lives in the API. Configure Stripe to send webhooks to the Railway-hosted API endpoint: `POST /api/billing/webhooks/stripe`.

Handle these Stripe events:
- `checkout.session.completed` → set org plan, store `stripe_customer_id` and `stripe_subscription_id`
- `customer.subscription.updated` → update org plan if changed
- `customer.subscription.deleted` → downgrade org to free plan, disable excess rules LIFO (newest first, preserving the user's oldest/most established rules)
- `invoice.payment_failed` → flag org, send email warning

#### 4. Plan Limit Enforcement
**File**: `apps/api/src/modules/rules/rules.service.ts` (update existing)

Enforce limits at rule creation/execution time:
- **Rule count**: reject `POST /api/rules` if org has reached `maxRules` for their plan
- **Daily executions**: check execution count before running a rule; skip and log if exceeded
- **Integration count**: reject `POST /api/integrations/:provider/connect` if at limit

Return clear error messages: `"You've reached the 5-rule limit on the Free plan. Upgrade to Pro for 50 rules."`

#### 5. Billing UI Updates
**Files**: `apps/web/src/app/(dashboard)/settings/page.tsx` (update billing tab)

- Show current plan with feature comparison table
- Usage meters: rules (3/5 used), executions today (47/100)
- "Upgrade" button for each plan → redirects to Stripe Checkout
- "Manage Subscription" → opens Stripe Customer Portal (change plan, update payment, cancel)
- Show upgrade prompts in-context: when hitting rule limit on create, show inline upgrade CTA

### Tests (TDD)

#### Unit Tests
- Plan limit enforcement: free plan at 5 rules rejects 6th; pro plan at 50 rejects 51st; unlimited plan never rejects
- Daily execution counter: increments correctly; resets at midnight UTC; respects plan limit
- Stripe webhook signature validation: valid sig accepted; invalid sig rejected

#### Integration Tests
- Stripe Checkout flow: create session → simulate webhook → verify org plan updated
- Downgrade flow: cancel subscription webhook → org reverted to free → extra rules disabled LIFO (newest first, not deleted)
- Usage endpoint: create rules and executions → verify counts match

### Success Criteria

#### Automated Verification
- [ ] Plan limit unit tests pass
- [ ] Stripe webhook handler tests pass (using Stripe test events)
- [ ] `turbo test` passes across all packages

#### Manual Verification
- [ ] Upgrade from Free to Pro via Stripe Checkout → plan updates in dashboard
- [ ] Plan limits enforced: Free user can't create 6th rule (gets upgrade prompt)
- [ ] Stripe Customer Portal accessible → can change plan, update card
- [ ] Cancel subscription → downgraded to Free, existing rules beyond limit are disabled
- [ ] Usage meters show correct counts on settings page

---

## Phase 7: Landing Page & Onboarding (Week 7, continued)

### Overview
Build the marketing landing page and new user onboarding flow. The landing page is part of the same Next.js app (route group `(marketing)`).

### Implementation

#### 1. Landing Page
**File**: `apps/web/src/app/(marketing)/page.tsx`

Sections (single scroll page):
1. **Hero**: "Simple rules for your dev workflow" + CTA "Get Started Free" + animated rule YAML example
2. **Problem**: "You're already hacking together scripts for..." (Vercel cost alerts, PR checks, DB monitors)
3. **How It Works**: 3-step visual (Define trigger → Set condition → Pick action)
4. **Integrations**: Logo grid (GitHub, Vercel, Supabase, Slack, Email) + "More coming soon"
5. **Example Rules**: 3 interactive YAML examples with syntax highlighting (users can toggle between them)
6. **Pricing**: 4-tier pricing cards (Free/Pro/Team/Business) with feature comparison
7. **FAQ**: Accordion with common questions
8. **Footer**: Links, social, legal

Design: clean, developer-focused, dark mode default. Use Tailwind + shadcn/ui. No heavy animations — fast load times matter.

#### 2. Pricing Page
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`

Dedicated pricing page with full feature comparison table:
- Feature rows grouped by category (Rules, Executions, Integrations, Team, Support)
- Monthly/annual toggle (annual = 2 months free)
- CTA buttons that go directly to signup → Stripe checkout

#### 3. Onboarding Flow
**Files**: `apps/web/src/app/(dashboard)/onboarding/page.tsx`, `components/onboarding/*.tsx`

After first sign-up, redirect to onboarding:

**Step 1: Connect Your First Integration**
- Show 5 integration cards → user picks one to connect
- Inline connection flow (no page navigation)

**Step 2: Create Your First Rule**
- Pre-built templates based on connected integration:
  - GitHub connected → "Comment on PRs without tests"
  - Vercel connected → "Alert when bill exceeds $50"
  - Supabase connected → "Monitor table row count"
- User selects template → pre-populated in visual builder → customize → save

**Step 3: Test Your Rule**
- "Run Now" button → show execution result inline
- Success → confetti / congratulations → redirect to dashboard

Goal: user has a working rule within 5 minutes of signing up.

#### 4. Rule Templates
**File**: `apps/api/src/modules/rules/templates/` + `apps/web/src/components/rule-builder/template-picker.tsx`

Pre-built rule templates (stored as YAML files):
1. **Vercel Cost Guard** — Alert when MTD bill exceeds threshold
2. **PR Without Tests** — Comment on PRs missing test files
3. **Supabase Row Limit** — Alert when table exceeds row count
4. **Deploy Notification** — Slack message on GitHub push to main
5. **Daily Digest** — Email summary of yesterday's executions

Templates appear in the "New Rule" page as a starting point.

### Tests (TDD)

#### Unit Tests
- Landing page components render without errors
- Pricing toggle switches between monthly/annual correctly
- Onboarding step navigation works (next/back/skip)
- Template picker loads templates and pre-populates builder

#### Integration Tests
- Full onboarding flow: sign up → connect integration → create rule from template → test run
- Template selection → rule created with correct YAML

### Success Criteria

#### Automated Verification
- [ ] Landing page renders (component tests pass)
- [ ] Pricing page renders with correct prices
- [ ] Onboarding flow component tests pass
- [ ] `next build` succeeds (no broken pages)
- [ ] Lighthouse performance score > 90 for landing page

#### Manual Verification
- [ ] Landing page loads fast, looks good on desktop and mobile
- [ ] All pricing cards show correct features and prices
- [ ] Sign up → onboarding flow → first rule created in < 5 minutes
- [ ] Templates pre-populate the rule builder correctly
- [ ] Onboarding can be skipped (link to dashboard)

---

## Phase 8: Polish, CI/CD & Launch Prep (Week 8)

### Overview
Final week: error handling, monitoring, CI/CD pipeline, documentation, and launch preparation.

### Implementation

#### 1. Error Handling & Edge Cases
**Files**: Various (across all modules)

- Global NestJS exception filter with structured error responses
- Rate limiting on authenticated API endpoints (express-rate-limit): 100 req/min for free, 1000 for paid
- **Webhook endpoint rate limiting**: IP-based rate limiting on `POST /api/webhooks/:ruleId/:secret` (50 req/min per IP) — these are public-facing and bypass auth/OrgGuard
- Webhook deduplication via `idempotency_key` column (already in schema and Phase 2)
- Graceful degradation when integration APIs are down (retry with exponential backoff, 3 attempts)
- Rule execution retry policy: 3 retries with backoff for transient failures, immediate fail for auth errors

#### 1b. Execution Log Retention Job
**File**: `apps/api/src/workers/log-retention.worker.ts`

BullMQ scheduled job (runs nightly at 3am UTC) that prunes old execution logs:
- Free plans: delete executions older than 30 days
- Paid plans (Pro/Team/Business): delete executions older than 90 days
- Uses batch deletes (1000 rows per query) to avoid long-running transactions

```typescript
// Runs daily at 3am UTC
await cleanupQueue.add('prune-logs', {}, {
  repeat: { pattern: '0 3 * * *' },
});
```

#### 1c. Multi-Rule YAML Batch Creation
**File**: `apps/api/src/modules/rules/rules.service.ts`

When a YAML file contains multiple rules, validate the batch against plan limits before creating any. If the batch would exceed the limit, reject the entire request with a clear message: `"Creating 5 rules would exceed your free plan limit (3/5 used). Upgrade or reduce to 2 rules."`

#### 2. Monitoring & Observability
**Files**: `apps/api/src/common/logger.ts`, `apps/api/src/common/metrics.ts`

- Structured logging with Pino (JSON format for Railway logs)
- Key metrics to track:
  - Rule executions per minute (total, by status)
  - API response times (p50, p95, p99)
  - BullMQ queue depth and processing time
  - Integration API call latency
- Health check endpoint includes: DB connection, Redis connection, BullMQ queue status

#### 3. CI/CD Pipeline
**File**: `.github/workflows/ci.yml`

```yaml
name: CI
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  lint-and-typecheck:
    name: Lint & Type Check
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with:
          version: 9
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: Lint
        run: pnpm turbo lint
      - name: Type Check
        run: pnpm turbo build

  test:
    name: Test
    runs-on: ubuntu-latest
    needs: lint-and-typecheck
    services:
      postgres:
        image: postgres:16
        env:
          POSTGRES_DB: tinyops_test
          POSTGRES_USER: test
          POSTGRES_PASSWORD: test
        ports:
          - 5432:5432
        options: >-
          --health-cmd pg_isready
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5
      redis:
        image: redis:7
        ports:
          - 6379:6379
        options: >-
          --health-cmd "redis-cli ping"
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
        with:
          version: 9
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - name: Run Tests
        run: pnpm turbo test
        env:
          DATABASE_URL: postgres://test:test@localhost:5432/tinyops_test
          REDIS_URL: redis://localhost:6379
```

#### 4. Deployment Configuration

**Vercel (frontend — `apps/web`):**
- Root directory: `apps/web`
- Build command: `cd ../.. && pnpm turbo build --filter=web`
- Framework: Next.js
- Environment variables: `NEXT_PUBLIC_API_URL`, `NEXTAUTH_SECRET`, `GITHUB_CLIENT_ID`, etc.

**Railway (backend — `apps/api`):**
- Nixpacks or Dockerfile build
- Start command: `node dist/main.js`
- Add PostgreSQL and Redis plugins
- Environment variables: `DATABASE_URL`, `REDIS_URL`, `STRIPE_SECRET_KEY`, etc.

**Railway (worker):**
- Same codebase as API, different start command: `node dist/workers/rule-executor.worker.js`
- Shares PostgreSQL and Redis with API

#### 5. Security Hardening
- CSRF protection on auth routes
- Helmet.js on NestJS for HTTP headers
- Input sanitization on all user-facing endpoints
- Credential encryption at rest (AES-256-GCM, key from env var)
- Webhook signature verification for GitHub and Stripe
- Rate limiting per org (not just per IP)
- SQL injection prevention (Drizzle ORM parameterizes all queries)

#### 6. Documentation
**Files**: `apps/web/src/app/(marketing)/docs/page.tsx`

Minimal docs page (part of Next.js app):
- Getting started guide
- YAML rule reference (all triggers, conditions, actions, operators)
- Integration setup guides (one per provider)
- API reference (for webhook URLs)

#### 7. Launch Checklist
- [ ] All tests green on CI
- [ ] Production database migrated
- [ ] Stripe products/prices created in live mode
- [ ] All environment variables set on Vercel and Railway
- [ ] Custom domain configured (tinyops.dev or tinyops.app)
- [ ] Error monitoring active (Sentry or similar)
- [ ] Prepare Show HN post
- [ ] Prepare Product Hunt launch
- [ ] Prepare Twitter/X announcement thread
- [ ] Record 60-second demo video

### Tests (TDD)

#### Unit Tests
- Rate limiter: respects per-plan limits; resets correctly
- Error handling: global exception filter returns correct status codes and messages
- Webhook deduplication: duplicate idempotency key skips execution

#### Integration Tests
- Full end-to-end: sign up → connect Vercel → create billing alert rule → trigger via schedule → Slack message received → execution logged
- CI pipeline: `turbo test` runs all tests with services (Postgres, Redis)

### Success Criteria

#### Automated Verification
- [ ] CI pipeline passes on `main` branch
- [ ] `turbo build` succeeds for all packages
- [ ] `turbo test` passes all unit and integration tests
- [ ] `turbo lint` passes with zero warnings
- [ ] Lighthouse score > 90 for landing page
- [ ] No high/critical vulnerabilities in `pnpm audit`

#### Manual Verification
- [ ] Full user journey: sign up → onboard → create rule → see it fire → view logs
- [ ] Upgrade plan → limits increase → can create more rules
- [ ] Landing page loads in < 2 seconds on 3G
- [ ] Dashboard works on Chrome, Firefox, Safari
- [ ] Mobile responsive: landing page and dashboard usable on phone
- [ ] Error states: disconnect internet → reconnect → app recovers gracefully

---

## Performance Considerations

- **BullMQ concurrency**: Start with 10 concurrent workers, scale horizontally by adding Railway instances
- **Database indexing**: All queries filter by `org_id` first (indexed), then by secondary filters
- **Execution log retention**: Keep 30 days for free, 90 days for paid. Background job prunes old logs nightly.
- **API response caching**: Cache integration check results for 1 minute (prevent rate-limiting upstream APIs)
- **YAML parsing**: Parse once on save, store parsed JSONB — never re-parse at execution time

## Migration Notes

Not applicable — this is a greenfield project. No data migration needed for v1.

## Security Considerations

| Concern | Mitigation |
|---------|------------|
| Credential storage | AES-256-GCM encryption at rest, key in env var |
| Tenant isolation | `org_id` enforced at guard level on every API request |
| Execution isolation | Timeout-enforced execution; per-provider HTTP timeouts; no `eval()` or dynamic code (v1 is declarative only) |
| Webhook spoofing | Secret token in webhook URL (`webhook_secret` column); signature verification for GitHub/Stripe; idempotency keys prevent duplicate processing |
| Rate abuse | Per-org rate limits; daily execution caps per plan; minimum poll intervals per plan; IP-based rate limiting on public webhook endpoints |
| XSS | React auto-escaping; CSP headers via Helmet.js |
| SQL injection | Drizzle ORM parameterized queries exclusively |

## References

- Research document: `.context/tinyops-research.md`
- Competitive analysis: Pipedream, Trigger.dev, Windmill, Activepieces (see research doc Section 12)
- Pricing strategy: research doc Section 7 (Revenue Model)
- Distribution strategy: research doc Section 7 (Distribution Strategy)
