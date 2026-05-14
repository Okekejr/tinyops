## AI Context Summary

- **Purpose**: Implement a 5-email lifecycle sequence (Day 0, 1, 3, 7, 14) to drive signup activation and free-to-paid conversion via Resend
- **Use When**: Building the lifecycle email system, modifying email scheduling, or extending onboarding flows
- **Key Components**: lifecycle_emails DB table, LifecycleEmailService, LifecycleEmailProcessor, 5 React Email templates, Resend tags for engagement tracking, Stripe promo codes
- **Critical Dependencies**: BullMQ, Resend, React Email, Drizzle ORM, existing notification preferences system, Stripe billing
- **Common Patterns**: BullMQ delayed jobs, state-check-at-send-time, template branching, `getDb()` from `@tinyops/db`, `appConfig` from `../../common/app-config`
- **Related Files**: `.context/reviews/479-business-review.md`, `.context/reviews/479-ux-review.md`, `.context/reviews/479-consumer-review.md`

# Lifecycle Email Sequence Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 2, 3, 4, 5, 6, 7, 8

## Overview

Implement a 5-email lifecycle sequence that nudges new signups toward activation and conversion. Emails fire on Day 0 (welcome), Day 1 (PR Health activation), Day 3 (value demonstration), Day 7 (case study + soft upgrade), and Day 14 (discount offer). The system uses BullMQ delayed jobs with state-checks at send time, content branching per user state, engagement-adaptive spacing, and smart skip logic.

**Why this matters:** Most indie SaaS leaks 80%+ of signups in the first week. This is the highest-ROI distribution work at ~$0.003/sequence cost with 50-100x expected ROI.

## Current State Analysis

### What Exists:
- **Email infrastructure** is production-ready: Resend client (`packages/email/src/client.ts`), 41 templates in `templates` map (`packages/email/src/index.ts:119-161`), BullMQ `EMAIL_DELIVERY` queue, webhook handling, bounce/complaint suppression, rate limiting (8/sec), deduplication
- **Welcome template** (`packages/email/src/templates/welcome.tsx:1-74`) sends on signup with workspace info and "Open your dashboard" CTA
- **14 notification categories** defined in `packages/shared/src/constants/notification-categories.ts`
- **Resend webhooks** handle `email.opened` and `email.clicked` but only log them — no DB tracking
- **Stripe promo codes** are enabled natively (`allow_promotion_codes: true` at `apps/api/src/modules/billing/billing.service.ts:118`)
- **Account deletion** flow has 30-day grace period with dedicated purge processor
- **DB access pattern**: `import { getDb, ... } from '@tinyops/db'` (verified across 107+ modules files)
- **Config access pattern**: `import { appConfig } from '../../common/app-config'` (plain export, not NestJS injectable)
- **Signup location**: User/org creation happens in `apps/web/src/lib/auth.ts:130-145` (NextAuth `authorize` callback → `findOrCreateOrgForUser`)
- **Unsubscribe URL pattern**: `${appConfig.frontendUrl}/unsubscribe/${token}` with token from `notificationsService.getOrCreateUnsubscribeToken(userId, orgId)` (see `apps/api/src/modules/pr-health/pr-health-digest.service.ts:313`)
- **Middleware auth redirect**: `apps/web/src/middleware.ts:43` sets `callbackUrl` to `pathname` only (query params lost)
- **Resend `sendEmail`**: Currently has no `tags` parameter — only `to`, `subject`, `react`, `unsubscribeUrl`, `idempotencyKey`

### Key Architectural Decisions (from reviews):
1. **DB access**: Use `getDb()` from `@tinyops/db`, NOT `import { db } from '../../common/database'`
2. **Config access**: Use `appConfig` plain import, NOT injectable `AppConfig`
3. **Signup trigger**: Frontend-initiated via NextAuth `events.signIn` callback (fires after JWT creation, API has no signup handler to hook into)
4. **Engagement tracking**: Extend `sendEmail` to accept Resend `tags` array, pass `lifecycleEmailId` as tag, parse in webhook handler
5. **Template registration**: Must add to both named exports AND the `templates` record map
6. **Unsubscribe URLs**: Use existing token-based system via `getOrCreateUnsubscribeToken`
7. **Sequence indicator**: Use pre-computed `emailOrdinal` (1-5), NOT `sequenceDay + 1`
8. **Promo codes**: Reuse one Stripe coupon, create unique promotion codes from it

## What We're NOT Doing

- Win-back sequences (Day 30, 60, 90) — future extension
- Expansion revenue emails (Pro → Team) — future extension
- Team invite loop emails — future extension
- A/B testing infrastructure — iterate manually first
- Custom email builder UI — templates are code-only
- Solo vs team buyer segmentation — V2 refinement

---

## Phase 1: Database Schema & Shared Constants

### Overview
Add the `lifecycle_emails` tracking table with a unique constraint to prevent duplicate sequences, the `ONBOARDING` notification category, shared types/constants, and lifecycle status enum.

### Implementation:

#### 1. Lifecycle emails schema
**File**: `packages/db/src/schema/lifecycle-emails.ts`

```typescript
import { pgTable, uuid, varchar, timestamp, integer, boolean, index, jsonb, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './users';
import { organizations } from './organizations';

export const LIFECYCLE_STATUS = {
  PENDING: 'pending',
  SENT: 'sent',
  SKIPPED: 'skipped',
  CANCELLED: 'cancelled',
  RESCHEDULED: 'rescheduled',
} as const;

export type LifecycleStatus = (typeof LIFECYCLE_STATUS)[keyof typeof LIFECYCLE_STATUS];

export const lifecycleEmails = pgTable(
  'lifecycle_emails',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    sequenceDay: integer('sequence_day').notNull(), // 0, 1, 3, 7, 14
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    variant: varchar('variant', { length: 50 }),
    skipReason: varchar('skip_reason', { length: 100 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    clickedAt: timestamp('clicked_at', { withTimezone: true }),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    jobId: varchar('job_id', { length: 100 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('idx_lifecycle_emails_org_user_day').on(table.orgId, table.userId, table.sequenceDay),
    index('idx_lifecycle_emails_status').on(table.status),
    index('idx_lifecycle_emails_job_id').on(table.jobId),
    index('idx_lifecycle_emails_pending_no_job').on(table.orgId, table.status),
  ],
);
```

The unique index on `(orgId, userId, sequenceDay)` prevents duplicate sequences without needing advisory locks (addresses senior review race condition finding).

#### 2. Export from schema index
**File**: `packages/db/src/schema/index.ts`

```typescript
export { lifecycleEmails, LIFECYCLE_STATUS } from './lifecycle-emails';
```

#### 3. Add ONBOARDING notification category
**File**: `packages/shared/src/constants/notification-categories.ts`

```typescript
// Add to NOTIFICATION_CATEGORIES object:
ONBOARDING: 'onboarding',

// Add to CATEGORY_LABELS:
onboarding: 'Getting started sequence',
```

Note: User-facing label is "Getting started sequence" (not "Onboarding tips" which sounds like generic SaaS spam). The internal constant remains `ONBOARDING` for code clarity.

#### 4. Add default preference for onboarding
**File**: `apps/api/src/modules/notifications/constants.ts`

```typescript
onboarding: { emailEnabled: true, emailFrequency: 'immediate' },
```

#### 5. Add lifecycle queue name
**File**: `apps/api/src/common/queue-config.ts`

```typescript
// Add to QUEUE_NAMES:
LIFECYCLE_EMAILS: 'lifecycle-emails',
```

#### 5b. Add internal API secret to app config
**File**: `apps/api/src/common/app-config.ts`

```typescript
// Add as a getter (matching existing pattern — appConfig uses lazy getters, not static properties):
get internalApiSecret(): string { return process.env.INTERNAL_API_SECRET ?? ''; },
```

This is used by the lifecycle controller (Phase 5, step 3) for server-to-server auth from the Next.js `jwt` callback.

#### 6. Lifecycle constants
**File**: `apps/api/src/modules/lifecycle/lifecycle.constants.ts`

```typescript
export const LIFECYCLE_DAYS = [0, 1, 3, 7, 14] as const;
export type LifecycleDay = (typeof LIFECYCLE_DAYS)[number];

export const LIFECYCLE_DELAYS_MS: Record<Exclude<LifecycleDay, 0>, number> = {
  1: 24 * 60 * 60 * 1000,
  3: 3 * 24 * 60 * 60 * 1000,
  7: 7 * 24 * 60 * 60 * 1000,
  14: 14 * 24 * 60 * 60 * 1000,
};

// Maps sequence day to email ordinal position (1-indexed) for "Email X of 5" indicator
export const LIFECYCLE_ORDINALS: Record<LifecycleDay, number> = {
  0: 1, 1: 2, 3: 3, 7: 4, 14: 5,
};

export const LIFECYCLE_SUBJECTS = {
  0: 'Your workspace is ready',
  1: 'Activate PR Health in one click',
  3: {
    active: (count: number) => `${count} issues found in your repos`,
    noIssues: 'Your workflow is clean',
    inactive: 'What governance catches for teams like yours',
  },
  7: {
    standard: 'Ship 40% faster with Pro',
    tips: 'Getting more from your workspace',
  },
  14: '20% off Pro for your first 3 months',
} as const;

export const SKIP_THRESHOLDS = {
  // Day 7: send upgrade if EITHER threshold met (OR logic, not AND)
  DAY_7_MIN_RULES: 3,
  DAY_7_MIN_EXECUTIONS: 5,
  // Day 14: skip if user has zero product usage
  DAY_14_MIN_EXECUTIONS: 1,
} as const;

// Day-appropriate subtitle for sequence indicator footer
export const SEQUENCE_SUBTITLES: Record<LifecycleDay, string> = {
  0: 'Getting started',
  1: 'Getting started',
  3: 'Getting started',
  7: 'Your workspace journey',
  14: 'Your 2-week check-in',
};
```

Day 0 is excluded from `LIFECYCLE_DELAYS_MS` since it is never enqueued as a delayed job (it IS the welcome email).

#### 7. Drizzle migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate`

### Tests (TDD):

#### Unit Tests:
- `LIFECYCLE_ORDINALS` maps all 5 days to ordinals 1-5
- `LIFECYCLE_SUBJECTS[3].active(5)` returns "TinyOps found 5 issues in your repos"
- `LIFECYCLE_STATUS` has all 5 values
- Unique constraint name matches expected pattern

#### Integration Tests:
- Migration applies cleanly
- Unique constraint rejects duplicate `(orgId, userId, sequenceDay)` inserts
- Cascade delete removes lifecycle records when org deleted

### Success Criteria:

#### Automated:
- [ ] Migration SQL generated successfully
- [ ] TypeScript compiles across all packages
- [ ] Lint passes

#### Manual:
- [ ] Migration applies to local DB
- [ ] Unique constraint verified with duplicate insert attempt

---

## Phase 2: User State Derivation Service

### Overview
Create a service that derives lifecycle-relevant user state from existing tables using `getDb()` pattern.

### Implementation:

#### 1. Lifecycle state service
**File**: `apps/api/src/modules/lifecycle/lifecycle-state.service.ts`

```typescript
import { Injectable } from '@nestjs/common';
import { getDb, integrations, rules, executions, organizations, orgMembers, lifecycleEmails, LIFECYCLE_STATUS } from '@tinyops/db';
import { eq, and, count, gte, sql, isNull } from 'drizzle-orm';

export interface LifecycleState {
  hasIntegration: boolean;
  integrationCount: number;
  hasActiveRules: boolean;
  activeRuleCount: number;
  hasExecutions: boolean;
  executionCount: number;
  issuesFoundCount: number;
  // Top 3 real issues for Day 3 email
  topIssues: Array<{ title: string; repoName: string; daysOld?: number }>;
  plan: string;
  isOwner: boolean;
  memberCount: number;
  daysSinceSignup: number;
  hasUpgraded: boolean;
  usagePercent: number;
  sequenceEmailsSent: number;
  lastEmailOpenedAt: Date | null;
  lastEmailClickedAt: Date | null;
}

@Injectable()
export class LifecycleStateService {
  async getUserState(userId: string, orgId: string): Promise<LifecycleState> {
    const db = getDb();

    // Batch-load all signals in parallel (QR-015)
    const [
      integrationRows,
      ruleRows,
      executionStats,
      orgRow,
      memberRows,
      lifecycleRows,
      topFindings,
    ] = await Promise.all([
      db.select({ id: integrations.id })
        .from(integrations)
        .where(eq(integrations.orgId, orgId))
        .limit(10),
      db.select({ id: rules.id })
        .from(rules)
        .where(and(eq(rules.orgId, orgId), eq(rules.enabled, true)))
        .limit(100),
      db.select({
        total: count(),
        withFindings: sql<number>`count(*) filter (where ${executions.conditionResult} = true)`,
      })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          gte(executions.startedAt, sql`now() - interval '14 days'`),
        ))
        .limit(1),
      db.select({
        plan: organizations.plan,
        ownerId: organizations.ownerId,
        createdAt: organizations.createdAt,
      })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1),
      db.select({ id: orgMembers.id })
        .from(orgMembers)
        .where(eq(orgMembers.orgId, orgId))
        .limit(100),
      db.select({
        sentCount: sql<number>`count(*) filter (where ${lifecycleEmails.status} = 'sent')`,
        lastOpened: sql<Date | null>`max(${lifecycleEmails.openedAt})`,
        lastClicked: sql<Date | null>`max(${lifecycleEmails.clickedAt})`,
      })
        .from(lifecycleEmails)
        .where(and(eq(lifecycleEmails.userId, userId), eq(lifecycleEmails.orgId, orgId)))
        .limit(1),
      // Top 3 findings for Day 3 active variant
      db.select({
        triggerData: executions.triggerData,
        startedAt: executions.startedAt,
      })
        .from(executions)
        .where(and(
          eq(executions.orgId, orgId),
          eq(executions.conditionResult, true),
          gte(executions.startedAt, sql`now() - interval '7 days'`),
        ))
        .orderBy(sql`${executions.startedAt} desc`)
        .limit(3),
    ]);

    const org = orgRow[0];
    const stats = executionStats[0];
    const lifecycle = lifecycleRows[0];
    const daysSinceSignup = org
      ? Math.floor((Date.now() - new Date(org.createdAt).getTime()) / 86_400_000)
      : 0;

    const topIssues = topFindings.map((f) => {
      const data = f.triggerData as Record<string, unknown> | null;
      return {
        title: (data?.title as string) ?? 'Issue detected',
        repoName: (data?.repoName as string) ?? 'repository',
        daysOld: f.startedAt ? Math.floor((Date.now() - new Date(f.startedAt).getTime()) / 86_400_000) : undefined,
      };
    });

    return {
      hasIntegration: integrationRows.length > 0,
      integrationCount: integrationRows.length,
      hasActiveRules: ruleRows.length > 0,
      activeRuleCount: ruleRows.length,
      hasExecutions: (stats?.total ?? 0) > 0,
      executionCount: stats?.total ?? 0,
      issuesFoundCount: stats?.withFindings ?? 0,
      topIssues,
      plan: org?.plan ?? 'free',
      isOwner: org?.ownerId === userId,
      memberCount: memberRows.length,
      daysSinceSignup,
      hasUpgraded: org?.plan !== 'free',
      usagePercent: this.computeUsagePercent(stats?.total ?? 0, org?.plan ?? 'free'),
      sequenceEmailsSent: lifecycle?.sentCount ?? 0,
      lastEmailOpenedAt: lifecycle?.lastOpened ?? null,
      lastEmailClickedAt: lifecycle?.lastClicked ?? null,
    };
  }

  private computeUsagePercent(executionCount: number, plan: string): number {
    const dailyLimits: Record<string, number> = { free: 100, pro: 1000, team: 5000, business: 10000 };
    const limit = dailyLimits[plan] ?? 100;
    return Math.min(100, Math.round((executionCount / (limit * 14)) * 100));
  }

  async shouldSkipSequence(userId: string, orgId: string): Promise<{ skip: boolean; reason?: string }> {
    const state = await this.getUserState(userId, orgId);

    if (state.hasUpgraded) return { skip: true, reason: 'already_upgraded' };
    if (!state.isOwner) return { skip: true, reason: 'not_org_owner' };

    return { skip: false };
  }
}
```

### Tests (TDD):

#### Unit Tests:
- Returns correct shape with all fields
- Handles org with no integrations (zero counts)
- `shouldSkipSequence` returns skip=true for upgraded org
- `shouldSkipSequence` returns skip=true for non-owner
- `topIssues` correctly parses triggerData JSONB

#### Integration Tests:
- Full state derivation with seeded DB data
- State returns `hasUpgraded: true` after plan change

### Success Criteria:

#### Automated:
- [ ] Tests pass
- [ ] TypeScript compiles
- [ ] No `tinyops/no-await-in-loop` violations (Promise.all used)
- [ ] All queries have `.limit()`

---

## Phase 3: Email Pipeline Extension (Resend Tags)

### Overview
Extend the email pipeline to support Resend tags for engagement tracking. Add a `tags` parameter to `sendEmail`, pass through `EmailJobData`, and correctly parse in webhook handler.

### Implementation:

#### 1. Extend SendEmailOptions with tags
**File**: `packages/email/src/client.ts`

Add to `SendEmailOptions` interface:
```typescript
tags?: Array<{ name: string; value: string }>;
```

In the `sendEmail` function, pass tags to Resend:
```typescript
const { data, error } = await resend.emails.send({
  from,
  to,
  subject,
  html,
  text: plainText,
  headers: Object.keys(headers).length > 0 ? headers : undefined,
  tags: options.tags,
});
```

Also extend `SendTemplateEmailOptions`:
```typescript
tags?: Array<{ name: string; value: string }>;
```

And pass through in `sendTemplateEmail`:
```typescript
return sendEmail({
  to,
  subject,
  react: element,
  unsubscribeUrl,
  idempotencyKey,
  tags,
});
```

#### 2. Extend EmailJobData with tags
**File**: `apps/api/src/modules/notifications/email-queue.service.ts`

Add `tags` to `EmailJobData` interface:
```typescript
export interface EmailJobData {
  to: string;
  subject: string;
  templateId: string;
  data: Record<string, unknown>;
  notificationId: string | null;
  unsubscribeUrl?: string | null;
  tags?: Array<{ name: string; value: string }>; // NEW: Resend tags for tracking
}
```

The `queueEmail` method signature (`async queueEmail(params: EmailJobData, options?: { delay?: number }): Promise<boolean>`) remains the same since `tags` is optional on `EmailJobData`.

#### 3. Pass tags through in email processor
**File**: `apps/api/src/modules/notifications/email.processor.ts`

The email processor uses a dynamic import for `sendTemplateEmail`. Update the existing call to include `tags`:

```typescript
// Existing pattern (dynamic import):
const { sendTemplateEmail } = await import('@tinyops/email');

const result = await sendTemplateEmail({
  to,
  subject,
  templateId,
  data,
  unsubscribeUrl,
  idempotencyKey: notificationId ?? undefined,
  tags: job.data.tags, // NEW: pass through Resend tags
});
```

Note: The processor destructures `to, subject, templateId, data, notificationId, unsubscribeUrl` from `job.data`. Add `tags` to the destructuring OR access via `job.data.tags` directly (simpler, less invasive).

#### 4. Extend webhook handler for lifecycle engagement
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`

Replace the log-only handlers. **Critical**: Wrap lifecycle tracking in try/catch so existing non-lifecycle webhook processing is never regressed:
```typescript
case 'email.opened':
case 'email.clicked': {
  logger.info({ eventType, to: data.to }, 'Email engagement event');

  // Track lifecycle email engagement (best-effort — must not break non-lifecycle webhooks)
  try {
    const lifecycleTag = (data.tags as Array<{name: string; value: string}> | undefined)
      ?.find((t) => t.name === 'lifecycleEmailId');
    if (lifecycleTag?.value) {
      const db = getDb();
      const field = eventType === 'email.opened' ? 'openedAt' : 'clickedAt';
      await db.update(lifecycleEmails)
        .set({ [field]: new Date() })
        .where(and(
          eq(lifecycleEmails.id, lifecycleTag.value),
          isNull(lifecycleEmails[field]),
        ));
    }
  } catch (err) {
    logger.error({ err: String(err), eventType }, 'Failed to track lifecycle engagement');
  }
  break;
}
```

Also add required imports at the top of the webhook service file:
```typescript
import { lifecycleEmails } from '@tinyops/db';
import { isNull } from 'drizzle-orm';
```

### Tests (TDD):

#### Unit Tests:
- `sendEmail` passes tags array to Resend API call
- `sendEmail` with no tags omits the field (undefined)
- `EmailJobData` accepts optional tags
- Webhook handler finds `lifecycleEmailId` tag and updates DB
- Webhook handler gracefully ignores events with no lifecycle tag

#### Integration Tests:
- Queue email with tags → process → verify tags reach Resend (mock)
- Simulate Resend webhook with tags → verify DB `openedAt` updated
- Second open event does NOT overwrite `openedAt` (IS NULL guard)

### Success Criteria:

#### Automated:
- [ ] Tests pass
- [ ] TypeScript compiles across email package and API
- [ ] Existing email tests still pass (no regression)

---

## Phase 4: Lifecycle Processor & Send Service

### Overview
BullMQ processor with state-check-at-send-time, smart skip logic, variant selection, and the send service using proper unsubscribe tokens.

### Implementation:

#### 1. Lifecycle email processor
**File**: `apps/api/src/modules/lifecycle/lifecycle-email.processor.ts`

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { logger } from '../../common/logger';
import { QUEUE_NAMES } from '../../common/queue-config';
import { LifecycleStateService, type LifecycleState } from './lifecycle-state.service';
import { LifecycleEmailService } from './lifecycle-email.service';
import { getDb, lifecycleEmails, LIFECYCLE_STATUS } from '@tinyops/db';
import { eq, and, isNull, lte } from 'drizzle-orm';
import { SKIP_THRESHOLDS, type LifecycleDay } from './lifecycle.constants';

export interface LifecycleJobData {
  userId: string;
  orgId: string;
  sequenceDay: LifecycleDay;
  lifecycleEmailId: string;
}

@Processor(QUEUE_NAMES.LIFECYCLE_EMAILS, { concurrency: 3 })
@Injectable()
export class LifecycleEmailProcessor extends WorkerHost {
  constructor(
    private readonly stateService: LifecycleStateService,
    private readonly emailService: LifecycleEmailService,
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly lifecycleQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<LifecycleJobData>): Promise<void> {
    // Handle orphan cron job (different shape, different logic)
    if (job.name === 'lifecycle-orphan-check') {
      await this.processOrphans();
      return;
    }

    const { userId, orgId, sequenceDay, lifecycleEmailId } = job.data;
    const db = getDb();

    // Check if this record was already cancelled (race condition guard)
    const [record] = await db.select({ status: lifecycleEmails.status })
      .from(lifecycleEmails)
      .where(eq(lifecycleEmails.id, lifecycleEmailId))
      .limit(1);

    if (!record || record.status !== LIFECYCLE_STATUS.PENDING) {
      logger.info({ lifecycleEmailId, status: record?.status }, 'Lifecycle email no longer pending, skipping');
      return;
    }

    const state = await this.stateService.getUserState(userId, orgId);

    // Global skip checks
    const skipResult = await this.stateService.shouldSkipSequence(userId, orgId);
    if (skipResult.skip) {
      await this.markSkipped(lifecycleEmailId, skipResult.reason!);
      return;
    }

    // Check if onboarding category is unsubscribed
    const unsubscribed = await this.emailService.isUnsubscribed(userId, orgId);
    if (unsubscribed) {
      await this.markSkipped(lifecycleEmailId, 'unsubscribed');
      return;
    }

    // Engagement-based stop: no opens after Day 3 with 2+ emails sent
    if (sequenceDay > 3 && state.sequenceEmailsSent >= 2 && !state.lastEmailOpenedAt) {
      await this.markSkipped(lifecycleEmailId, 'zero_engagement');
      logger.info({ userId, orgId, sequenceDay }, 'Lifecycle sequence stopped: zero engagement');
      return;
    }

    // Adaptive spacing: if Day 1 not opened within 48h, delay Day 3
    if (sequenceDay === 3) {
      const shouldDelay = await this.checkAdaptiveDelay(userId, orgId);
      if (shouldDelay) {
        await this.markRescheduled(lifecycleEmailId, 'adaptive_delay');
        await this.emailService.rescheduleEmail(lifecycleEmailId, 24 * 60 * 60 * 1000);
        return;
      }
    }

    // Day-specific skip logic
    const daySkip = this.shouldSkipDay(sequenceDay, state);
    if (daySkip.skip) {
      await this.markSkipped(lifecycleEmailId, daySkip.reason!);
      return;
    }

    // Determine variant
    const variant = this.selectVariant(sequenceDay, state);

    // Send the email
    await this.emailService.sendLifecycleEmail({
      userId,
      orgId,
      sequenceDay,
      variant,
      state,
      lifecycleEmailId,
    });

    // Update tracking record
    await db.update(lifecycleEmails)
      .set({ status: LIFECYCLE_STATUS.SENT, variant, sentAt: new Date() })
      .where(eq(lifecycleEmails.id, lifecycleEmailId));

    logger.info({ userId, orgId, sequenceDay, variant }, 'Lifecycle email sent');
  }

  private shouldSkipDay(day: LifecycleDay, state: LifecycleState): { skip: boolean; reason?: string } {
    switch (day) {
      case 1:
        if (state.hasActiveRules && state.hasExecutions) {
          return { skip: true, reason: 'already_activated' };
        }
        return { skip: false };

      case 3:
        return { skip: false }; // All states have variants

      case 7:
        // Use OR logic: either enough rules OR enough executions means engaged
        if (state.activeRuleCount < SKIP_THRESHOLDS.DAY_7_MIN_RULES &&
            state.executionCount < SKIP_THRESHOLDS.DAY_7_MIN_EXECUTIONS) {
          // Below both thresholds — send tips variant instead of skipping
          return { skip: false }; // Will select 'tips' variant
        }
        if (state.hasUpgraded) {
          return { skip: true, reason: 'already_upgraded' };
        }
        return { skip: false };

      case 14:
        if (state.hasUpgraded) {
          return { skip: true, reason: 'already_upgraded' };
        }
        if (state.executionCount < SKIP_THRESHOLDS.DAY_14_MIN_EXECUTIONS) {
          return { skip: true, reason: 'no_product_usage' };
        }
        return { skip: false };

      default:
        return { skip: false };
    }
  }

  private selectVariant(day: LifecycleDay, state: LifecycleState): string {
    switch (day) {
      case 1:
        if (!state.hasIntegration) return 'no_integration';
        return 'has_integration';

      case 3:
        if (state.hasExecutions && state.issuesFoundCount > 0) return 'active_with_issues';
        if (state.hasExecutions) return 'active_no_issues';
        if (state.hasIntegration) return 'connected_no_executions';
        return 'inactive';

      case 7:
        // Below both thresholds = tips variant
        if (state.activeRuleCount < SKIP_THRESHOLDS.DAY_7_MIN_RULES &&
            state.executionCount < SKIP_THRESHOLDS.DAY_7_MIN_EXECUTIONS) {
          return 'tips';
        }
        if (state.executionCount > 10) return 'power_user';
        return 'standard';

      case 14:
        if (state.executionCount > 0) return 'active_free';
        return 'dormant_free';

      default:
        return 'default';
    }
  }

  private async checkAdaptiveDelay(userId: string, orgId: string): Promise<boolean> {
    const db = getDb();
    const [day1Record] = await db.select({
      openedAt: lifecycleEmails.openedAt,
      sentAt: lifecycleEmails.sentAt,
      status: lifecycleEmails.status,
    })
      .from(lifecycleEmails)
      .where(and(
        eq(lifecycleEmails.userId, userId),
        eq(lifecycleEmails.orgId, orgId),
        eq(lifecycleEmails.sequenceDay, 1),
      ))
      .limit(1);

    if (!day1Record || day1Record.status !== LIFECYCLE_STATUS.SENT) return false;
    if (day1Record.openedAt) return false; // Was opened, no delay needed

    const sentAt = day1Record.sentAt;
    if (sentAt && Date.now() - sentAt.getTime() < 48 * 60 * 60 * 1000) {
      return true; // Less than 48h since Day 1 sent, not opened — delay
    }

    return false;
  }

  private async markSkipped(id: string, reason: string): Promise<void> {
    const db = getDb();
    await db.update(lifecycleEmails)
      .set({ status: LIFECYCLE_STATUS.SKIPPED, skipReason: reason })
      .where(eq(lifecycleEmails.id, id));
  }

  private async markRescheduled(id: string, reason: string): Promise<void> {
    const db = getDb();
    await db.update(lifecycleEmails)
      .set({ status: LIFECYCLE_STATUS.RESCHEDULED, skipReason: reason })
      .where(eq(lifecycleEmails.id, id));
  }
}
```

#### 2. Lifecycle email send service
**File**: `apps/api/src/modules/lifecycle/lifecycle-email.service.ts`

```typescript
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, users, organizations, notificationPreferences, lifecycleEmails } from '@tinyops/db';
import { eq, and } from 'drizzle-orm';
import { EmailQueueService } from '../notifications/email-queue.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LifecyclePromoService } from './lifecycle-promo.service';
import { appConfig } from '../../common/app-config';
import { LIFECYCLE_SUBJECTS, LIFECYCLE_ORDINALS, SEQUENCE_SUBTITLES, type LifecycleDay } from './lifecycle.constants';
import { QUEUE_NAMES, JOB_RETENTION } from '../../common/queue-config';
import type { LifecycleState } from './lifecycle-state.service';
import { logger } from '../../common/logger';

interface SendParams {
  userId: string;
  orgId: string;
  sequenceDay: LifecycleDay;
  variant: string;
  state: LifecycleState;
  lifecycleEmailId: string;
}

@Injectable()
export class LifecycleEmailService {
  constructor(
    private readonly emailQueue: EmailQueueService,
    private readonly notificationsService: NotificationsService,
    private readonly promoService: LifecyclePromoService,
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly lifecycleQueue: Queue,
  ) {}

  async sendLifecycleEmail(params: SendParams): Promise<void> {
    const { userId, orgId, sequenceDay, variant, state, lifecycleEmailId } = params;
    const db = getDb();

    // Resolve email at send time (handles email changes mid-sequence)
    const [user] = await db.select({ email: users.email, firstName: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      logger.warn({ userId }, 'Lifecycle email: user not found at send time');
      return;
    }

    const [org] = await db.select({ name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    // Generate proper unsubscribe token (existing system)
    const unsubscribeToken = await this.notificationsService.getOrCreateUnsubscribeToken(userId, orgId);
    const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}?c=onboarding`;

    const subject = this.getSubject(sequenceDay, variant, state);
    const templateId = this.getTemplateId(sequenceDay);

    // Generate promo code for Day 14 (must happen before queueing)
    let promoCode: string | undefined;
    let promoExpiresAt: string | undefined;
    if (sequenceDay === 14) {
      const promo = await this.promoService.createPromoCode(orgId);
      if (promo) {
        promoCode = promo.code;
        promoExpiresAt = promo.expiresAt.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      }
    }

    await this.emailQueue.queueEmail({
      to: user.email,
      subject,
      templateId,
      data: {
        firstName: user.firstName ?? user.email.split('@')[0],
        workspaceName: org?.name ?? 'Your workspace',
        variant,
        state: {
          hasIntegration: state.hasIntegration,
          integrationCount: state.integrationCount,
          activeRuleCount: state.activeRuleCount,
          executionCount: state.executionCount,
          issuesFoundCount: state.issuesFoundCount,
          topIssues: state.topIssues,
          usagePercent: state.usagePercent,
          memberCount: state.memberCount,
        },
        emailOrdinal: LIFECYCLE_ORDINALS[sequenceDay],
        sequenceTotal: 5,
        sequenceSubtitle: SEQUENCE_SUBTITLES[sequenceDay],
        lifecycleEmailId,
        appUrl: appConfig.frontendUrl,
        unsubscribeUrl,
        ...(promoCode && { promoCode, promoExpiresAt }),
      },
      notificationId: null,
      unsubscribeUrl,
      tags: [{ name: 'lifecycleEmailId', value: lifecycleEmailId }],
    });
  }

  async isUnsubscribed(userId: string, orgId: string): Promise<boolean> {
    const db = getDb();
    const [pref] = await db.select({ emailEnabled: notificationPreferences.emailEnabled })
      .from(notificationPreferences)
      .where(and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.orgId, orgId),
        eq(notificationPreferences.category, NOTIFICATION_CATEGORIES.ONBOARDING),
      ))
      .limit(1);

    return pref ? !pref.emailEnabled : false;
  }

  async rescheduleEmail(lifecycleEmailId: string, additionalDelayMs: number): Promise<void> {
    const db = getDb();
    const [record] = await db.select({
      jobId: lifecycleEmails.jobId,
      scheduledFor: lifecycleEmails.scheduledFor,
    })
      .from(lifecycleEmails)
      .where(eq(lifecycleEmails.id, lifecycleEmailId))
      .limit(1);

    if (!record?.jobId) return;

    try {
      const oldJob = await this.lifecycleQueue.getJob(record.jobId);
      if (oldJob) {
        const jobData = oldJob.data;
        await oldJob.remove();

        const newScheduledFor = new Date(record.scheduledFor.getTime() + additionalDelayMs);
        const delayFromNow = Math.max(0, newScheduledFor.getTime() - Date.now());
        const newJobId = `lifecycle-${jobData.orgId}-day-${jobData.sequenceDay}-${Date.now()}`;

        const newJob = await this.lifecycleQueue.add(
          `lifecycle-day-${jobData.sequenceDay}`,
          jobData,
          {
            delay: delayFromNow,
            jobId: newJobId,
            removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
            removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
            attempts: 3,
            backoff: { type: 'exponential', delay: 60_000 },
          },
        );

        // Reset to pending with new job ID for the rescheduled attempt
        await db.update(lifecycleEmails)
          .set({ jobId: newJob.id, scheduledFor: newScheduledFor, status: 'pending', skipReason: null })
          .where(eq(lifecycleEmails.id, lifecycleEmailId));
      }
    } catch (error) {
      logger.warn({ error: String(error), lifecycleEmailId }, 'Failed to reschedule lifecycle email');
    }
  }

  private getSubject(day: LifecycleDay, variant: string, state: LifecycleState): string {
    switch (day) {
      case 0: return LIFECYCLE_SUBJECTS[0];
      case 1: return LIFECYCLE_SUBJECTS[1];
      case 3:
        if (variant === 'active_with_issues') return LIFECYCLE_SUBJECTS[3].active(state.issuesFoundCount);
        if (variant === 'active_no_issues') return LIFECYCLE_SUBJECTS[3].noIssues;
        return LIFECYCLE_SUBJECTS[3].inactive;
      case 7:
        return variant === 'tips' ? LIFECYCLE_SUBJECTS[7].tips : LIFECYCLE_SUBJECTS[7].standard;
      case 14: return LIFECYCLE_SUBJECTS[14];
      default: return 'Update from your workspace';
    }
  }

  private getTemplateId(day: LifecycleDay): string {
    const map: Record<LifecycleDay, string> = {
      0: 'welcome', // Existing template (enhanced in Phase 6, keeps existing registry key)
      1: 'lifecycle-activation',
      3: 'lifecycle-value-demo',
      7: 'lifecycle-case-study',
      14: 'lifecycle-upgrade-offer',
    };
    return map[day];
  }
}
```

Key fixes from reviews:
- Uses `getDb()` pattern (not `import { db }`)
- Uses `appConfig` plain import (not injectable)
- Uses `getOrCreateUnsubscribeToken` for proper token-based unsubscribe URLs
- Passes `emailOrdinal` (pre-computed 1-5) instead of `sequenceDay + 1`
- Passes Resend `tags` with `lifecycleEmailId` for engagement tracking
- Reschedule uses timestamp in job ID to prevent collisions
- After reschedule, resets status to `pending` (not leaving as `rescheduled`)

### Tests (TDD):

#### Unit Tests:
- Processor checks record status before processing (cancelled = skip)
- Day 7 skip logic uses OR (either threshold met = send)
- Day 14 skips when `executionCount === 0`
- Adaptive spacing returns true when Day 1 sent <48h ago and not opened
- `selectVariant` returns 'tips' for Day 7 when below both thresholds
- Reschedule includes timestamp in job ID (no collision)
- `sendLifecycleEmail` generates token-based unsubscribe URL

#### Integration Tests:
- Full processor flow with seeded state
- Race condition: cancelled record is not processed
- Adaptive spacing: Day 3 rescheduled then processed on retry

### Success Criteria:

#### Automated:
- [ ] All tests pass
- [ ] No `no-await-in-loop` violations
- [ ] No unbounded queries

---

## Phase 5: Scheduling Service & Sequence Lifecycle

### Overview
Service that starts sequences, handles cancellation, and integrates with signup via a new API endpoint (since signup happens in the frontend).

### Implementation:

#### 1. Lifecycle scheduler service
**File**: `apps/api/src/modules/lifecycle/lifecycle-scheduler.service.ts`

```typescript
import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, lifecycleEmails, organizations, LIFECYCLE_STATUS } from '@tinyops/db';
import { eq, and, inArray } from 'drizzle-orm';
import { QUEUE_NAMES, JOB_RETENTION } from '../../common/queue-config';
import { LIFECYCLE_DELAYS_MS, type LifecycleDay } from './lifecycle.constants';
import { appConfig } from '../../common/app-config';
import { logger } from '../../common/logger';

@Injectable()
export class LifecycleSchedulerService {
  constructor(
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly queue: Queue,
  ) {}

  async startSequence(userId: string, orgId: string): Promise<void> {
    const db = getDb();

    // Verify user is org owner
    const [org] = await db.select({ ownerId: organizations.ownerId, timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org || org.ownerId !== userId) {
      logger.debug({ userId, orgId }, 'Lifecycle: not org owner, skipping');
      return;
    }

    // Check suppression: user already has an active sequence in any org
    const [existingAnyOrg] = await db.select({ id: lifecycleEmails.id })
      .from(lifecycleEmails)
      .where(and(
        eq(lifecycleEmails.userId, userId),
        eq(lifecycleEmails.status, LIFECYCLE_STATUS.PENDING),
      ))
      .limit(1);

    if (existingAnyOrg) {
      logger.debug({ userId, orgId }, 'Lifecycle: user already has active sequence');
      return;
    }

    // Insert all records atomically using ON CONFLICT DO NOTHING (unique constraint handles races)
    const now = new Date();
    const daysToSchedule: Array<Exclude<LifecycleDay, 0>> = [1, 3, 7, 14];
    const timezone = org.timezone ?? 'UTC';

    // Day 0 is the existing welcome email — it's already sent by the signup flow
    // (welcome template queued in email queue during org creation).
    // We record it as SENT for sequence completeness/tracking only.
    const allRecords = [
      { orgId, userId, sequenceDay: 0, status: LIFECYCLE_STATUS.SENT, scheduledFor: now, sentAt: now },
      ...daysToSchedule.map((day) => ({
        orgId,
        userId,
        sequenceDay: day,
        status: LIFECYCLE_STATUS.PENDING,
        scheduledFor: new Date(now.getTime() + LIFECYCLE_DELAYS_MS[day]),
      })),
    ];

    const inserted = await db.insert(lifecycleEmails)
      .values(allRecords)
      .onConflictDoNothing({ target: [lifecycleEmails.orgId, lifecycleEmails.userId, lifecycleEmails.sequenceDay] })
      .returning();

    if (inserted.length === 0) {
      logger.debug({ userId, orgId }, 'Lifecycle: sequence already exists (conflict)');
      return;
    }

    // Enqueue delayed jobs for pending records
    const pendingRecords = inserted.filter((r) => r.status === LIFECYCLE_STATUS.PENDING);
    const failedEnqueues: string[] = [];

    // eslint-disable-next-line tinyops/no-await-in-loop -- bounded to max 4 lifecycle days per org
    for (const record of pendingRecords) {
      const day = record.sequenceDay as Exclude<LifecycleDay, 0>;
      const delay = this.calculateSendTime(LIFECYCLE_DELAYS_MS[day], timezone);

      try {
        const job = await this.queue.add(
          `lifecycle-day-${day}`,
          {
            userId,
            orgId,
            sequenceDay: day,
            lifecycleEmailId: record.id,
          },
          {
            delay,
            jobId: `lifecycle-${orgId}-day-${day}`,
            removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
            removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
            attempts: 3,
            backoff: { type: 'exponential', delay: 60_000 },
          },
        );

        await db.update(lifecycleEmails)
          .set({ jobId: job.id })
          .where(eq(lifecycleEmails.id, record.id));
      } catch (error) {
        logger.error({ error: String(error), lifecycleEmailId: record.id, day }, 'Failed to enqueue lifecycle job');
        failedEnqueues.push(record.id);
      }
    }

    // QR-011 compensation: if any enqueue failed, mark those records for retry by orphan cron
    if (failedEnqueues.length > 0) {
      logger.warn({ orgId, failedCount: failedEnqueues.length }, 'Some lifecycle jobs failed to enqueue, orphan cron will retry');
    }

    logger.info({ userId, orgId, scheduled: pendingRecords.length - failedEnqueues.length }, 'Lifecycle sequence started');
  }

  async cancelSequence(orgId: string, reason: string): Promise<void> {
    const db = getDb();

    const pending = await db.select({ id: lifecycleEmails.id, jobId: lifecycleEmails.jobId })
      .from(lifecycleEmails)
      .where(and(
        eq(lifecycleEmails.orgId, orgId),
        eq(lifecycleEmails.status, LIFECYCLE_STATUS.PENDING),
      ))
      .limit(20);

    if (pending.length === 0) return;

    // Mark all pending as cancelled FIRST (before removing jobs) to win race condition
    const pendingIds = pending.map((r) => r.id);
    await db.update(lifecycleEmails)
      .set({ status: LIFECYCLE_STATUS.CANCELLED, skipReason: reason })
      .where(inArray(lifecycleEmails.id, pendingIds));

    // Then remove BullMQ jobs (best-effort, processor also checks status)
    // eslint-disable-next-line tinyops/no-await-in-loop -- bounded to max 4 items
    for (const record of pending) {
      if (record.jobId) {
        try {
          const job = await this.queue.getJob(record.jobId);
          if (job) await job.remove();
        } catch {
          // Job may be active or already removed — processor will check status
        }
      }
    }

    logger.info({ orgId, reason, cancelled: pending.length }, 'Lifecycle sequence cancelled');
  }

  private calculateSendTime(baseDelayMs: number, timezone: string): number {
    const targetDate = new Date(Date.now() + baseDelayMs);

    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: 'numeric',
        hour12: false,
      });
      const currentHour = parseInt(formatter.format(targetDate), 10);
      if (Number.isNaN(currentHour)) return baseDelayMs;

      const hoursUntil10AM = (10 - currentHour + 24) % 24;
      let adjustedDate = new Date(targetDate.getTime() + hoursUntil10AM * 60 * 60 * 1000);

      // Skip weekends (use numeric getDay() — locale-independent)
      const dayNum = adjustedDate.getDay(); // 0=Sun, 6=Sat
      if (dayNum === 6) adjustedDate = new Date(adjustedDate.getTime() + 2 * 86_400_000); // Sat → Mon
      if (dayNum === 0) adjustedDate = new Date(adjustedDate.getTime() + 86_400_000); // Sun → Mon

      return Math.max(0, adjustedDate.getTime() - Date.now());
    } catch {
      // Invalid timezone — fall back to raw delay
      return baseDelayMs;
    }
  }
}
```

Key fixes from reviews:
- Uses `onConflictDoNothing` with unique constraint (prevents race condition without advisory lock)
- Cancellation marks DB records BEFORE removing jobs (wins race with active processor)
- Processor double-checks `status === PENDING` before processing (belt-and-suspenders)
- `calculateSendTime` uses org timezone from DB (not hardcoded)
- Failed enqueues are logged for orphan cron compensation (QR-011)
- DST limitation accepted (documented in Performance section)

#### 2. Orphan cron for compensation (QR-011)
**File**: `apps/api/src/modules/lifecycle/lifecycle-orphan.scheduler.ts`

```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { getDb, lifecycleEmails, LIFECYCLE_STATUS } from '@tinyops/db';
import { eq, and, isNull, lte } from 'drizzle-orm';
import { QUEUE_NAMES, JOB_RETENTION } from '../../common/queue-config';
import { logger } from '../../common/logger';

@Injectable()
export class LifecycleOrphanScheduler implements OnModuleInit {
  constructor(
    @InjectQueue(QUEUE_NAMES.LIFECYCLE_EMAILS) private readonly queue: Queue,
  ) {}

  async onModuleInit() {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'lifecycle-orphan-check') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    // Run every hour to find orphaned pending records with no jobId
    await this.queue.add('lifecycle-orphan-check', {}, {
      repeat: { pattern: '0 * * * *' },
      removeOnComplete: { count: JOB_RETENTION.SHORT_COMPLETE },
      removeOnFail: { count: JOB_RETENTION.SHORT_FAIL },
    });

    logger.info('Lifecycle orphan check cron registered');
  }
}
```

The orphan check is handled in the lifecycle processor. Add a handler for the `lifecycle-orphan-check` job name:

```typescript
// In LifecycleEmailProcessor.process():
if (job.name === 'lifecycle-orphan-check') {
  await this.processOrphans();
  return;
}

private async processOrphans(): Promise<void> {
  const db = getDb();
  const orphans = await db.select({ id: lifecycleEmails.id, userId: lifecycleEmails.userId, orgId: lifecycleEmails.orgId, sequenceDay: lifecycleEmails.sequenceDay })
    .from(lifecycleEmails)
    .where(and(
      eq(lifecycleEmails.status, LIFECYCLE_STATUS.PENDING),
      isNull(lifecycleEmails.jobId),
      lte(lifecycleEmails.scheduledFor, new Date()),
    ))
    .limit(10); // Small batch to keep loop bounded (QR-001)

  // Enqueue jobs and collect ID→jobId mappings for batch update
  const updates: Array<{ id: string; jobId: string }> = [];

  // eslint-disable-next-line tinyops/no-await-in-loop -- bounded to max 10 items, BullMQ requires sequential add for unique jobIds
  for (const orphan of orphans) {
    try {
      const enqueued = await this.lifecycleQueue.add(
        `lifecycle-day-${orphan.sequenceDay}`,
        { userId: orphan.userId, orgId: orphan.orgId, sequenceDay: orphan.sequenceDay, lifecycleEmailId: orphan.id },
        { attempts: 3, backoff: { type: 'exponential', delay: 60_000 } },
      );
      updates.push({ id: orphan.id, jobId: enqueued.id! });
    } catch (err) {
      logger.error({ err: String(err), lifecycleEmailId: orphan.id }, 'Failed to re-enqueue orphan');
    }
  }

  // Batch update DB records with job IDs (QR-001 compliant)
  if (updates.length > 0) {
    // Use individual updates within a single transaction for atomicity
    await Promise.all(
      updates.map((u) => db.update(lifecycleEmails).set({ jobId: u.jobId }).where(eq(lifecycleEmails.id, u.id)))
    );
    logger.info({ count: updates.length }, 'Re-enqueued orphan lifecycle emails');
  }
}
```

The BullMQ `add` calls are sequential (each needs a unique job ID and we can't predict IDs ahead of time), but the limit is 10 — acceptable for a bounded loop. The DB updates are batched via `Promise.all` to satisfy QR-001.

#### 3. API endpoint for triggering sequence
**File**: `apps/api/src/modules/lifecycle/lifecycle.controller.ts`

```typescript
import { Controller, Post, Body, Headers, UnauthorizedException, InternalServerErrorException } from '@nestjs/common';
import { LifecycleSchedulerService } from './lifecycle-scheduler.service';
import { appConfig } from '../../common/app-config';
import { timingSafeEqual } from 'crypto';

@Controller('lifecycle')
export class LifecycleController {
  constructor(private readonly scheduler: LifecycleSchedulerService) {}

  @Post('start')
  async startSequence(
    @Body() body: { userId: string; orgId: string },
    @Headers('x-internal-secret') internalSecret?: string,
  ): Promise<{ started: boolean }> {
    // Reject if secret is not configured (prevents empty-string bypass)
    const expected = appConfig.internalApiSecret;
    if (!expected || expected.length < 32) {
      throw new InternalServerErrorException('Internal API secret not configured');
    }

    // Timing-safe comparison prevents secret enumeration via response timing
    if (!internalSecret || internalSecret.length !== expected.length ||
        !timingSafeEqual(Buffer.from(internalSecret), Buffer.from(expected))) {
      throw new UnauthorizedException('Invalid internal secret');
    }

    if (!body.userId || !body.orgId) {
      return { started: false };
    }
    await this.scheduler.startSequence(body.userId, body.orgId);
    return { started: true };
  }
}
```

This uses a shared `INTERNAL_API_SECRET` environment variable for server-to-server auth between the Next.js frontend and NestJS API. Security measures:
- **Timing-safe comparison** (`crypto.timingSafeEqual`) prevents secret enumeration via response timing
- **Empty secret guard** rejects all requests if the env var is missing (prevents auth bypass)
- **Minimum length check** (32 chars) ensures adequate entropy

The endpoint is NOT guarded by `JwtAuthGuard` because the jwt callback fires before the session is returned to the client. The internal secret pattern is simpler and appropriate for this server-to-server call.

#### 4. Frontend signup hook via NextAuth events
**File**: `apps/web/src/lib/auth.ts`

The lifecycle trigger cannot be placed in the `authorize` callback because no JWT/session token exists at that point (it's created downstream in the `jwt` callback). Instead, use NextAuth's `events.signIn` callback, which fires AFTER the JWT is created and the user is fully authenticated:

The trigger is placed inside the `jwt` callback (NOT `events.signIn`) because:
- `events.signIn` receives the raw OAuth profile user object, NOT the enriched token — so `defaultOrgId` is unavailable for GitHub OAuth signups
- `isNewUser` is NOT populated for JWT-strategy providers (only for database adapters)
- The `jwt` callback is the exact point where `token.orgId` is guaranteed for BOTH credential and OAuth flows

```typescript
// In the jwt callback, add lifecycle triggers in two places:

// 1. Credential signup path (inside the existing `if (user)` block):
if (user) {
  token.userId = user.id;
  token.orgId = (user as any).defaultOrgId;
  token.orgRole = (user as any).orgRole;

  // Trigger lifecycle for new credential signups
  if ((user as any).isNewUser && token.orgId) {
    fetch(`${process.env.NEXT_PUBLIC_API_URL}/lifecycle/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-secret': process.env.INTERNAL_API_SECRET!,
      },
      body: JSON.stringify({ userId: token.userId, orgId: token.orgId }),
    }).catch((err) => console.error('[lifecycle] Failed to trigger sequence:', err));
  }
}

// 2. GitHub OAuth path (inside the existing `if (!existingUser)` block around line 196):
if (!existingUser) {
  // ... existing code that creates user and org ...
  const org = await findOrCreateOrgForUser(newUser.id, ...);
  token.orgId = org.id;

  // Trigger lifecycle for new GitHub OAuth signups
  fetch(`${process.env.NEXT_PUBLIC_API_URL}/lifecycle/start`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-secret': process.env.INTERNAL_API_SECRET!,
    },
    body: JSON.stringify({ userId: newUser.id, orgId: org.id }),
  }).catch((err) => console.error('[lifecycle] Failed to trigger sequence:', err));
}
```

For **credential signup**, set `(user as any).isNewUser = true` in the `authorize` callback when a new user is created (i.e., when `credentials.action === 'signup'`). This flag persists into the `jwt` callback's `user` parameter.

**Why this works:**
- `jwt` callback fires for BOTH credential and OAuth logins
- `token.orgId` is guaranteed populated at this point (set in the same callback)
- New users are explicitly detected: credentials via `isNewUser` flag, GitHub via `!existingUser` branch
- Returning user logins never hit this code path (they only enter the `if (trigger === 'update')` branch)
- Fire-and-forget with `.catch(err => console.error(...))` satisfies QR-009 (error logging)
- The API's `onConflictDoNothing` is a safety net if the call fires twice

**No intermediate Next.js API route needed**: The `events.signIn` callback runs server-side within the Next.js process (not in the browser), so it can call the NestJS API directly with the internal secret. No CORS concerns.

**NestJS endpoint** — accepts internal secret auth:

```typescript
@Controller('lifecycle')
export class LifecycleController {
  constructor(private readonly scheduler: LifecycleSchedulerService) {}

  @Post('start')
  @UseGuards(InternalOrJwtAuthGuard)
  async startSequence(@Body() body: { userId: string; orgId: string }): Promise<{ started: boolean }> {
    await this.scheduler.startSequence(body.userId, body.orgId);
    return { started: true };
  }
}
```

Where `InternalOrJwtAuthGuard` validates either `x-internal-secret` header OR a valid JWT Bearer token. This pattern already exists in the codebase for webhook handlers.

Note: If the `signIn` event fails silently, no lifecycle records are created. The orphan cron only helps for records that exist in DB but have no BullMQ job — it cannot compensate for the trigger never firing. For robustness, consider adding a fallback: a cron that finds orgs created in the last hour with no `lifecycle_emails` records and starts their sequences.

#### 5. Integration hooks (cancellation)

Three cancellation triggers, each using the most appropriate pattern:

**Billing service** — NO code change needed. The billing service ALREADY emits `'org.plan-changed'` with `{ orgId, newPlan }` at `billing.service.ts:403,426`. The `LifecycleEventListener` (Phase 8, step 3) subscribes to this event and cancels only when `newPlan !== 'free'`.

**Account service** (`apps/api/src/modules/account/account.service.ts`):
Direct injection (no circular dep risk):
```typescript
// In confirmAccountDeletion(), after setting deletionStatus:
await this.lifecycleScheduler.cancelSequence(orgId, 'account_deletion');
```

**Notifications service** (`apps/api/src/modules/notifications/notifications.service.ts`):
Emit event to avoid circular dependency (LifecycleModule imports NotificationsModule):
```typescript
// In the method that disables a notification category:
if (!emailEnabled) {
  this.eventEmitter.emit('notification.category.disabled', { userId, orgId, category });
}
```

The `LifecycleEventListener` (Phase 8, step 3) subscribes to this event.

### Tests (TDD):

#### Unit Tests:
- `startSequence`: creates 5 records (1 sent + 4 pending)
- `startSequence`: does nothing for non-owner
- `startSequence`: uses `onConflictDoNothing` (no duplicate error)
- `startSequence`: suppresses if user has active sequence in another org
- `cancelSequence`: marks DB records first, then removes jobs
- `calculateSendTime`: targets 10 AM on weekday
- `calculateSendTime`: pushes Saturday → Monday
- `calculateSendTime`: falls back to raw delay on invalid timezone

#### Integration Tests:
- Full signup → API call → verify 4 BullMQ jobs
- Upgrade → verify remaining jobs cancelled and DB updated
- Concurrent `startSequence` calls → only one sequence created

### Success Criteria:

#### Automated:
- [ ] Tests pass
- [ ] No circular dependency errors at bootstrap
- [ ] TypeScript compiles

#### Manual:
- [ ] Create user, call POST /lifecycle/start, verify jobs in BullMQ
- [ ] Upgrade user, verify pending jobs removed

---

## Phase 6: Email Templates

### Overview
Enhance the welcome template and create 4 new lifecycle templates. All templates use proper `emailOrdinal` for the sequence indicator, include "Questions? Reply to this email" line, and add trust signals where needed.

### Implementation:

#### 1. Enhance welcome template (Day 0)
**File**: `packages/email/src/templates/welcome.tsx`

Full structural changes per UX review:
- Change heading: "Welcome to TinyOps" → "Your workspace is ready"
- Add `<StatusIndicator status="success" label="Workspace created" />` at top
- Remove the 3-step `<StepList>` (too generic)
- Keep the DataCard (workspace info)
- Change CTA: "Open your dashboard" → "Connect GitHub" linking to `/integrations/github`
- Add secondary text link: "Or explore the dashboard first" → `/dashboard`
- Shorten body to 2 sentences
- Change `category="welcome"` to `category="Getting started sequence"` (human-readable label rendered in footer unsubscribe text; the Layout component renders category directly as a string)
- Add sequence indicator: "Email 1 of 5 · Getting started"
- Keep "Questions? Reply to this email" line

#### 2. Lifecycle activation template (Day 1)
**File**: `packages/email/src/templates/lifecycle-activation.tsx`

Props: `firstName, variant, appUrl, emailOrdinal, sequenceTotal, sequenceSubtitle, unsubscribeUrl`

- Preview text: "See stale PRs, oversized diffs, and missing tests flagged automatically." (distinct from subject)
- Use plain `<Text>` elements with dot prefixes for feature bullets (NOT numbered StepList — these are parallel items, not sequential steps)
- CTA: "Activate PR Health" (has_integration) / "Connect GitHub" (no_integration)
- Trust signals below CTA: "Read-only access. We never see your code, only PR metadata. Disconnect anytime in Settings."
- "Questions? Reply to this email" before sequence indicator
- Sequence indicator: `Email {emailOrdinal} of {sequenceTotal} · {sequenceSubtitle}`

#### 3. Lifecycle value demo template (Day 3)
**File**: `packages/email/src/templates/lifecycle-value-demo.tsx`

Props: `firstName, variant, state, appUrl, emailOrdinal, sequenceTotal, sequenceSubtitle, unsubscribeUrl`

Four content branches:
- **active_with_issues**: MetricRow (Health score | PRs Analyzed | Issues Found) + top 3 real issues with severity dots + "View full report" CTA → `{appUrl}/dashboard`
- **active_no_issues**: "Your workflow is clean" positive framing + MetricRow + "View dashboard" CTA → `{appUrl}/dashboard`
- **connected_no_executions**: Forward-looking educational content: "While your rules wait for the next PR, here are 3 things teams configure..." Single CTA: "Configure your rules" → `{appUrl}/rules`. NOT "nothing happened" messaging.
- **inactive**: Sample DataCard with example findings + "Connect GitHub" CTA → `{appUrl}/integrations/github`

All variants include "Questions? Reply to this email" and sequence indicator.

#### 4. Lifecycle case study template (Day 7)
**File**: `packages/email/src/templates/lifecycle-case-study.tsx`

Props: `firstName, variant, state, appUrl, emailOrdinal, sequenceTotal, sequenceSubtitle, unsubscribeUrl`

Two variants:
- **standard/power_user**: Case study quote in DataCard + "What Pro unlocks" checklist + soft CTA "See Pro plan details" + "No pressure. Your free plan keeps working."
- **tips**: Educational content — "Getting more from TinyOps" with 3 power tips for their usage level. No upgrade ask.

Heading: "Ship 40% faster with Pro" (no brand repetition — logo is already at top).
Feature list uses periods not em-dashes: "Cost Guard. Catches cloud spend spikes before they ship."

#### 5. Lifecycle upgrade offer template (Day 14)
**File**: `packages/email/src/templates/lifecycle-upgrade-offer.tsx`

Props: `firstName, variant, state, promoCode, promoExpiresAt, appUrl, emailOrdinal, sequenceTotal, sequenceSubtitle, unsubscribeUrl`

- Preview text varies by variant:
  - `active_free`: `${promoCode ? `Use code ${promoCode} for 20% off Pro, valid for 7 days.` : '20% off Pro for your first 3 months.'}`
  - `dormant_free`: "Your workspace is still running. Here is what you might have missed."
- StatusIndicator: info / "2-week check-in"
- ProgressBar showing usage (active variant)
- CodeBlock for promo code
- "We will not ask again." closing (signals finality)
- Framed as "early adopter pricing" not generic discount

#### 6. Register all templates in email package
**File**: `packages/email/src/index.ts`

Add imports at top:
```typescript
import { LifecycleActivation } from './templates/lifecycle-activation';
import { LifecycleValueDemo } from './templates/lifecycle-value-demo';
import { LifecycleCaseStudy } from './templates/lifecycle-case-study';
import { LifecycleUpgradeOffer } from './templates/lifecycle-upgrade-offer';
```

Add to named exports and type exports.

**CRITICAL**: Add to the `templates` record map:
```typescript
'lifecycle-activation': { component: LifecycleActivation, from: 'transactional' },
'lifecycle-value-demo': { component: LifecycleValueDemo, from: 'transactional' },
'lifecycle-case-study': { component: LifecycleCaseStudy, from: 'transactional' },
'lifecycle-upgrade-offer': { component: LifecycleUpgradeOffer, from: 'transactional' },
```

Without this, `sendTemplateEmail` will throw "Unknown email template" for all lifecycle emails.

**Note on Day 0**: The existing `'welcome'` template entry in the registry stays as-is (key = `'welcome'`). The lifecycle send service uses `getTemplateId(0) → 'welcome'` which resolves against the existing entry. The template file is enhanced in-place (structural changes above) but keeps its registry identity.

### Tests (TDD):

#### Unit Tests:
- Each template renders without throwing with PreviewProps
- Sequence indicator shows correct ordinal (not `sequenceDay + 1`)
- Day 1 template includes trust signals text
- Day 3 active variant renders MetricRow with Health/Analyzed/Issues
- Day 3 active_with_issues renders top issues list
- Day 7 tips variant has no upgrade CTA
- Day 14 dormant variant has re-engagement preview text
- All templates include "Questions? Reply to this email"
- No em-dashes in any template copy

#### Integration Tests:
- All 4 new templates exist in `templates` map
- `sendTemplateEmail('lifecycle-activation', ...)` resolves without error
- Templates render to valid HTML via `render()`

### Success Criteria:

#### Automated:
- [ ] Template smoke tests pass
- [ ] `templates` map includes all 4 lifecycle entries
- [ ] TypeScript compiles
- [ ] Lint passes (no em-dashes in strings)

#### Manual:
- [ ] React Email preview shows all templates correctly
- [ ] Mobile viewport (320px) renders acceptably
- [ ] Dark mode looks correct
- [ ] Sequence indicator shows "Email 3 of 5" for Day 3 (not "Email 4 of 5")

---

## Phase 7: Stripe Promo Codes

### Overview
Use Stripe's native system. Create ONE reusable coupon (20% off, 3 months), then create unique single-use promotion codes from it for each Day 14 email.

### Implementation:

#### 1. Lifecycle promo service
**File**: `apps/api/src/modules/lifecycle/lifecycle-promo.service.ts`

```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import Stripe from 'stripe';
import { appConfig } from '../../common/app-config';
import { logger } from '../../common/logger';

@Injectable()
export class LifecyclePromoService implements OnModuleInit {
  private stripe: Stripe | null = null;
  private couponId: string | null = null;

  constructor() {
    if (appConfig.stripeSecretKey) {
      this.stripe = new Stripe(appConfig.stripeSecretKey);
    }
  }

  async onModuleInit() {
    if (!this.stripe) {
      logger.warn('Stripe not configured — lifecycle promo codes disabled');
      return;
    }
    await this.ensureCouponExists();
  }

  private async ensureCouponExists(): Promise<void> {
    if (!this.stripe) return;
    try {
      const coupons = await this.stripe.coupons.list({ limit: 100 });
      const existing = coupons.data.find((c) => c.metadata?.source === 'lifecycle_sequence');
      if (existing) {
        this.couponId = existing.id;
        return;
      }

      const coupon = await this.stripe.coupons.create({
        percent_off: 20,
        duration: 'repeating',
        duration_in_months: 3,
        name: 'Early adopter - 20% off 3 months',
        metadata: { source: 'lifecycle_sequence' },
      });
      this.couponId = coupon.id;
      logger.info({ couponId: coupon.id }, 'Lifecycle coupon created');
    } catch (error) {
      logger.error({ error: String(error) }, 'Failed to ensure lifecycle coupon exists');
    }
  }

  async createPromoCode(orgId: string): Promise<{ code: string; expiresAt: Date } | null> {
    if (!this.stripe) return null;
    if (!this.couponId) {
      await this.ensureCouponExists();
      if (!this.couponId) return null;
    }

    try {
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const promoCode = await this.stripe.promotionCodes.create({
        coupon: this.couponId,
        max_redemptions: 1,
        expires_at: Math.floor(expiresAt.getTime() / 1000),
        metadata: { orgId, source: 'lifecycle_email' },
      });

      return { code: promoCode.code, expiresAt };
    } catch (error) {
      logger.error({ error: String(error), orgId }, 'Failed to create lifecycle promo code');
      return null;
    }
  }
}
```

Fixes from reviews: Reuses one coupon (no proliferation), creates only unique promo codes from it.

#### 2. Integration into Day 14 send flow

The promo code generation is integrated directly into `LifecycleEmailService.sendLifecycleEmail` (see Phase 4, step 2). It calls `this.promoService.createPromoCode(orgId)` before queueing the email and includes `promoCode` + `promoExpiresAt` in the template data. If Stripe is not configured or creation fails, the template gracefully falls back to generic "20% off" copy without a specific code.

### Tests (TDD):

#### Unit Tests:
- `ensureCouponExists` finds existing coupon (no duplicate creation)
- `createPromoCode` uses stored couponId
- Returns null on Stripe error (no throw)
- Promo code has max_redemptions=1 and 7-day expiry

#### Integration Tests:
- (Stripe test mode) Create promo → verify single coupon exists → verify code works

### Success Criteria:

#### Automated:
- [ ] Unit tests pass with mocked Stripe
- [ ] TypeScript compiles

#### Manual:
- [ ] Stripe dashboard shows one lifecycle coupon (not many)
- [ ] Generated promo code works at checkout

---

## Phase 8: Middleware Fix & Module Wiring

### Overview
Fix the auth redirect to preserve query params (critical for Day 14 promo links), wire the NestJS module with event-based unsubscribe hook to avoid circular dependency, and handle remaining edge cases.

### Implementation:

#### 1. Fix middleware to preserve query params
**File**: `apps/web/src/middleware.ts`

Change line 43:
```typescript
// Before:
loginUrl.searchParams.set('callbackUrl', pathname);

// After:
const fullPath = pathname + (request.nextUrl.search || '');
loginUrl.searchParams.set('callbackUrl', fullPath);
```

This ensures `/settings?tab=billing&promo=TINYOPS20` survives the login redirect.

#### 2. Lifecycle module (event-based, no circular deps)
**File**: `apps/api/src/modules/lifecycle/lifecycle.module.ts`

```typescript
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QUEUE_NAMES } from '../../common/queue-config';
import { LifecycleEmailProcessor } from './lifecycle-email.processor';
import { LifecycleEmailService } from './lifecycle-email.service';
import { LifecycleSchedulerService } from './lifecycle-scheduler.service';
import { LifecycleStateService } from './lifecycle-state.service';
import { LifecyclePromoService } from './lifecycle-promo.service';
import { LifecycleOrphanScheduler } from './lifecycle-orphan.scheduler';
import { LifecycleEventListener } from './lifecycle-event.listener';
import { LifecycleController } from './lifecycle.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.LIFECYCLE_EMAILS }),
    NotificationsModule, // For EmailQueueService and NotificationsService
  ],
  controllers: [LifecycleController],
  providers: [
    LifecycleEmailProcessor,
    LifecycleEmailService,
    LifecycleSchedulerService,
    LifecycleStateService,
    LifecyclePromoService,
    LifecycleOrphanScheduler,
    LifecycleEventListener,
  ],
  exports: [LifecycleSchedulerService],
})
export class LifecycleModule {}
```

#### 3. Event listener (avoids circular dep)
**File**: `apps/api/src/modules/lifecycle/lifecycle-event.listener.ts`

```typescript
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { LifecycleSchedulerService } from './lifecycle-scheduler.service';

@Injectable()
export class LifecycleEventListener {
  constructor(private readonly scheduler: LifecycleSchedulerService) {}

  // Billing service already emits 'org.plan-changed' with { orgId, newPlan? }
  // See apps/api/src/modules/billing/billing.service.ts lines 403, 426, 1119
  @OnEvent('org.plan-changed')
  async handlePlanChanged(payload: { orgId: string; newPlan?: string }): Promise<void> {
    // Only cancel if upgraded FROM free. The event also fires from refreshPlanCache()
    // without newPlan, so guard against that case to avoid false cancellation.
    if (payload.newPlan && payload.newPlan !== 'free') {
      await this.scheduler.cancelSequence(payload.orgId, 'upgraded');
    }
  }

  // NotificationsService must emit this event when a category is disabled
  // (see step 3b below for the emit code to add)
  @OnEvent('notification.category.disabled')
  async handleCategoryDisabled(payload: { orgId: string; category: string }): Promise<void> {
    if (payload.category === 'onboarding') {
      await this.scheduler.cancelSequence(payload.orgId, 'unsubscribed');
    }
  }

  // AccountService emits this in confirmAccountDeletion()
  // (see step 3c below for the emit code to add)
  @OnEvent('account.deletion.confirmed')
  async handleAccountDeletion(payload: { orgId: string }): Promise<void> {
    await this.scheduler.cancelSequence(payload.orgId, 'account_deletion');
  }
}
```

**Important notes on existing events:**
- `org.plan-changed` is ALREADY emitted by the billing service (no code change needed there). However it fires in 3 places: checkout completion (has `newPlan`), subscription update (has `newPlan`), and `refreshPlanCache()` (NO `newPlan`). The guard `if (payload.newPlan && payload.newPlan !== 'free')` prevents blind cancellation.
- `notification.category.disabled` does NOT currently exist — it must be added (see 3b).
- Account deletion does NOT use EventEmitter2. Handle via direct injection instead (see 3c).

#### 3b. Emit category disabled event from notifications service
**File**: `apps/api/src/modules/notifications/notifications.service.ts`

In the method that updates notification preferences (when `emailEnabled` is set to `false` for a category), add:

```typescript
// After successfully disabling a category in updatePreference():
if (updates.emailEnabled === false) {
  this.eventEmitter.emit('notification.category.disabled', { userId, orgId, category });
}
```

**Also** in `batchDisableNonMandatory()` (which disables ALL non-mandatory categories at once, e.g., from an "unsubscribe from all" link):

```typescript
// After the batch SQL update succeeds:
this.eventEmitter.emit('notification.category.disabled', { userId, orgId, category: 'onboarding' });
```

Without this, clicking "unsubscribe from all" on the unsubscribe page would disable the onboarding preference but NOT cancel the pending lifecycle sequence.

`NotificationsService` does NOT currently inject `EventEmitter2` (only `SuppressionService` and `NotificationTriggerProcessor` do in that module). Add the injection:
```typescript
import { EventEmitter2 } from '@nestjs/event-emitter';

// Add to constructor:
constructor(
  // ...existing deps...
  private readonly eventEmitter: EventEmitter2,
) {}
```

`EventEmitterModule` is already registered globally (via `@nestjs/event-emitter` in `app.module.ts`), so no module-level import is needed.

#### 3c. Account deletion cancellation (event-based)
**File**: `apps/api/src/modules/account/account.service.ts`

The account deletion flow does NOT currently use EventEmitter2. To keep the pattern consistent with other cancellation triggers and avoid adding a module import dependency, emit an event:

```typescript
import { EventEmitter2 } from '@nestjs/event-emitter';

// Add to constructor:
private readonly eventEmitter: EventEmitter2,

// In confirmAccountDeletion(), after setting deletionStatus to 'pending_deletion':
// Note: orgId is resolved via getUserPrimaryOrgId() which can return null
const userOrgId = await this.getUserPrimaryOrgId(user.id);
if (userOrgId) {
  this.eventEmitter.emit('account.deletion.confirmed', { orgId: userOrgId });
}
```

Then add the listener in the event listener file:
```typescript
@OnEvent('account.deletion.confirmed')
async handleAccountDeletion(payload: { orgId: string }): Promise<void> {
  await this.scheduler.cancelSequence(payload.orgId, 'account_deletion');
}
```

This avoids AccountModule needing to import LifecycleModule and keeps all lifecycle cancellation triggers event-driven (consistent pattern).

#### 4. Re-subscribe behavior
When the onboarding category is re-enabled and pending lifecycle emails exist, do NOT resume automatically. The preference toggle label should show "Getting started sequence (complete)" once all emails are sent/cancelled. This is the simplest approach that avoids false expectations.

#### 5. Register module in app
**File**: `apps/api/src/app.module.ts`

```typescript
import { LifecycleModule } from './modules/lifecycle/lifecycle.module';
// Add to imports array
```

### Tests (TDD):

#### Unit Tests:
- Middleware preserves query params in callbackUrl
- Event listener cancels on `notification.category.disabled` for 'onboarding'
- Event listener cancels on `org.plan-changed` only when `newPlan !== 'free'`
- Event listener ignores `org.plan-changed` when `newPlan` is undefined (refreshPlanCache case)
- Internal secret auth rejects invalid secrets
- Module resolves all dependencies without circular error

#### Integration Tests:
- Navigate to `/settings?tab=billing&promo=CODE` → redirect to login → redirect back with params
- Emit 'notification.category.disabled' event → sequence cancelled
- Emit 'org.plan-changed' with `{ orgId, newPlan: 'pro' }` → sequence cancelled
- Emit 'org.plan-changed' with `{ orgId }` (no newPlan) → sequence NOT cancelled
- Full app module bootstraps without errors

### Success Criteria:

#### Automated:
- [ ] Middleware test verifies query param preservation
- [ ] App module bootstraps in test mode
- [ ] No circular dependency errors
- [ ] All event listeners fire correctly

#### Manual:
- [ ] Click Day 14 CTA with expired session → login → land on billing with promo param
- [ ] Unsubscribe from "Getting started sequence" → verify remaining emails cancelled

---

## Testing Strategy

Tests are integrated into each phase (TDD). Coverage summary:

| Layer | Tool | Coverage |
|-------|------|----------|
| Unit | Vitest | State derivation, skip logic, variant selection, timezone calc, promo service |
| Integration | Vitest + test DB | Processor flow, webhook tracking, sequence lifecycle, race conditions |
| Template | React Email render | All templates render, variant branching, sequence indicator correctness |
| Pipeline | Vitest | Tags pass through EmailJobData → sendEmail → Resend API |
| E2E | Manual | Full signup → email delivery → open tracking → adaptive spacing |

---

## Performance Considerations

- **State derivation**: 7 parallel queries per lifecycle email send. At 1000+ daily signups, consider Redis caching with 1-hour TTL.
- **BullMQ job volume**: 4 jobs per signup. At 100 signups/day = 400 delayed jobs (well within limits).
- **Stripe API calls**: 1 call per Day 14 email (create promo code from existing coupon). No proliferation concern.
- **DST limitation**: Delay calculations are computed at schedule time. A DST transition during a 14-day window may shift delivery by ±1 hour. Accepted as V1 limitation — not worth the complexity of re-calculating at execution time for a ±1h variance.
- **Orphan cron**: Runs hourly, queries `pending` records with `jobId IS NULL`. At scale, add index on `(status, jobId)` (already included in schema).

---

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001 | Yes | `Promise.all` for state queries; bounded `for...of` loops (max 4 items) with ESLint disable comment |
| QR-002 | Yes | Every `db.select()` has `.limit()` |
| QR-003 | Yes | `parseInt` only on `Intl.DateTimeFormat` output with `isNaN` guard |
| QR-004 | Yes | `metadata` JSONB typed with `.$type<Record<string, unknown>>()` |
| QR-009 | Yes | Promo service catches errors and logs; failed enqueues logged at error level |
| QR-010 | Yes | BullMQ jobs have `attempts: 3` with exponential backoff; no polling loops |
| QR-011 | Yes | Orphan cron compensates for failed BullMQ enqueues after DB insert |
| QR-012 | Yes | Status values in `LIFECYCLE_STATUS` constant; queue names in `QUEUE_NAMES` |
| QR-013 | Yes | All config via `appConfig` import (plain module export pattern) |
| QR-015 | Yes | Bulk-load via `Promise.all` in state derivation |

## ESLint Rules Compliance

| ESLint Rule | Status |
|-------------|--------|
| `tinyops/no-parseint-without-validation` | PASS — NaN guard on Intl output |
| `tinyops/no-unbounded-query` | PASS — all queries have `.limit()` |
| `tinyops/no-await-in-loop` | PASS — bounded loops (max 4) with documented ESLint disable |
| `tinyops/no-new-map-without-bounded` | N/A — no Map usage |
| `no-restricted-syntax` (process.env) | PASS — all via `appConfig` |
| `no-restricted-syntax` (empty catch) | PASS — all catches have logging or are bounded best-effort cleanup |

---

## Changelog

**Include entry:** Yes
**Reason:** New user-facing feature that drives activation and conversion
**Category:** feature
**Draft title:** "Lifecycle email sequence"
**Draft summary:** "Automated 5-email onboarding sequence nudges new signups toward activation and conversion with smart skip logic, personalized content variants, and engagement-adaptive timing."

---

## Migration Notes

- New table `lifecycle_emails` requires migration: `pnpm --filter @tinyops/db drizzle-kit generate` then apply
- No data migration needed — table starts empty
- New notification category `onboarding` appears in users' preference pages as "Getting started sequence"
- Existing users will NOT receive lifecycle emails (sequence only starts on new signup)
- Stripe: one coupon created on first boot (idempotent via metadata check)
- Middleware change (query param preservation) is backwards-compatible
- New env var: `INTERNAL_API_SECRET` — shared between Next.js frontend and NestJS API for server-to-server auth on lifecycle start endpoint. Add to both `apps/web/.env.local` and `apps/api/.env.local`
- Add `internalApiSecret` to `appConfig` in `apps/api/src/common/app-config.ts`

---

## Review Findings Addressed

| Source | Finding | Resolution |
|--------|---------|------------|
| Senior BLOCKER | Wrong DB access pattern (`db` from nonexistent module) | Changed to `getDb()` from `@tinyops/db` throughout |
| Senior BLOCKER | Resend tags mechanism doesn't exist | Extended `sendEmail`, `EmailJobData`, and email processor to pass tags |
| Senior BLOCKER | Templates not in `templates` map | Explicit `templates` record entries in Phase 6 |
| Senior BLOCKER | Signup hook in wrong location | New API endpoint + frontend fire-and-forget POST |
| Consumer BLOCKER | Unsubscribe URL format incompatible | Uses `getOrCreateUnsubscribeToken` (existing token system) |
| Consumer BLOCKER | Deep-link CTAs lose query params through auth | Middleware fix: `pathname + search` in callbackUrl |
| Senior HIGH | Wrong config pattern (injectable) | Changed to `appConfig` plain import |
| Senior HIGH | Race condition in sequence start | Unique constraint + `onConflictDoNothing` |
| Senior HIGH | Adaptive spacing marks as skipped then reschedules | Added `RESCHEDULED` status; reschedule resets to `pending` |
| Senior HIGH | QR-011: DB before BullMQ with no compensation | Orphan cron compensates |
| Consumer HIGH | "Email X of 5" off-by-one | `LIFECYCLE_ORDINALS` map + `emailOrdinal` prop |
| Consumer HIGH | Unsubscribe race condition | DB update BEFORE job removal; processor checks record status |
| Consumer HIGH | Day 7 dead zone (AND logic) | Changed to OR logic + `tips` variant fallback |
| Consumer HIGH | No trust signals in Day 1 | Added trust copy below CTA |
| UX HIGH | Day 0 missing structural changes | Full welcome template rewrite in Phase 6 |
| UX HIGH | Notification category naming | Kept `ONBOARDING` internally, user-facing label is "Getting started sequence" |
| UX HIGH | Day 3 missing health score metric | MetricRow shows Health Score / PRs Analyzed / Issues Found |
| UX HIGH | Day 3 missing individual issue list | Top 3 real issues with severity dots from state.topIssues |
| Senior MEDIUM | Circular dependency | Event-based listener (EventEmitter2) |
| Senior MEDIUM | Missing user timezone | Looks up `organizations.timezone` in `startSequence` |
| Senior MEDIUM | Stripe coupon proliferation | One reusable coupon, many promo codes |
| Consumer MEDIUM | Cold-start Day 3 "nothing happened" | Educational forward-looking content for connected_no_executions |
| Consumer MEDIUM | B2B brand discount concern | Framed as "early adopter pricing" not generic sale |
| Consumer MEDIUM | Re-subscribe behavior unspecified | Documented: no auto-resume, label shows "complete" |
| Consumer MEDIUM | DST edge case | Accepted as ±1h variance, documented |
| Consumer MEDIUM | Adaptive spacing status semantics | `RESCHEDULED` status + reset to `pending` after reschedule |
| UX MEDIUM | Day 7 hardcoded generic subject | "Ship 40% faster with Pro" (no brand repetition) |
| UX MEDIUM | Day 1 preview text duplicates subject | Changed to value-first: "See stale PRs, oversized diffs..." |
| UX MEDIUM | Day 0 category inconsistency | Changed to `category="onboarding"` |
| UX MEDIUM | Missing "Reply to this email" footer | Added to all lifecycle templates |
| UX MEDIUM | Day 7 brand repetition | Removed "TinyOps" from heading |
| UX LOW | StepList for non-sequential items | Plain text with dot prefixes in Day 1 |
| UX LOW | Sequence indicator math bug | Pre-computed `emailOrdinal` via `LIFECYCLE_ORDINALS` |
| UX LOW | Day 14 dormant sends to inactive | Skip when `executionCount === 0` |
| UX LOW | Touch targets not upsized | Noted as V2 enhancement (meets minimum already) |
| UX LOW | Em-dash in copy | Sentences with periods, not em-dashes |
| Consumer LOW | Welcome CTA "Connect GitHub" when already connected | Accepted trade-off (most users connected at signup time via OAuth) |
| Consumer LOW | Sequence subtitle patronizing by Day 14 | Day-appropriate subtitles: "Getting started" → "Your TinyOps journey" → "Your 2-week check-in" |
| Consumer LOW | Day 14 dormant preview text | Variant-specific preview text |
| Senior NIT | Status string literals | Extracted to `LIFECYCLE_STATUS` constant |
| Senior NIT | LIFECYCLE_DELAYS_MS includes Day 0 | Removed Day 0, typed as `Exclude<LifecycleDay, 0>` |
| Senior NIT | `lastLoginDaysAgo` always null | Removed from interface |
| **Iteration 2** | | |
| Senior-2 BLOCKER | Event listener uses wrong `billing.plan.upgraded` event name | Changed to `org.plan-changed` (actual event emitted by billing service) with guard against undefined `newPlan` |
| Senior-2 BLOCKER | Event listener uses nonexistent `account.deletion.confirmed` event | Account service uses direct injection of LifecycleSchedulerService (no event needed, no circular dep) |
| Senior-2 BLOCKER | Frontend trigger in `authorize` callback has no JWT | Moved to NextAuth `events.signIn` callback + server-to-server internal secret auth |
| Senior-2 BLOCKER | Processor uses dynamic import pattern, plan code doesn't match | Updated to show `const { sendTemplateEmail } = await import(...)` pattern with tags |
| Senior-2 HIGH | `org.plan-changed` also fires from refreshPlanCache without newPlan | Guard: only cancel when `payload.newPlan && payload.newPlan !== 'free'` |
| Senior-2 HIGH | Day 0 marked SENT without being queued | Added comment: welcome email is sent by signup flow, lifecycle records it for tracking |
| Senior-2 HIGH | `notification.category.disabled` event never emitted | Added emit code in notifications.service.ts (Phase 8, step 3b) |
| Senior-2 HIGH | `appConfig.stripeSecretKey` can be undefined | Guard: `if (appConfig.stripeSecretKey)` before creating Stripe client |
| Senior-2 HIGH | `LifecyclePromoService` not in `LifecycleEmailService` constructor | Added to constructor and imports |
| Consumer-2 HIGH | Tags passthrough not matching real processor destructuring | Clarified: access `job.data.tags` directly rather than destructuring |
| Consumer-2 MEDIUM | Orphan cron has no processing implementation | Added `processOrphans()` method to lifecycle processor |
| UX-2 MEDIUM | Day 3 subject repeats "TinyOps" brand | Changed to "X issues found in your repos" and "What governance catches..." |
| UX-2 MEDIUM | Day 3 connected_no_executions variant lacks concrete CTA | Added: "Configure your rules" → `/rules` |
| UX-2 MEDIUM | `queueEmail` not explicitly shown to accept `tags` | Showed full updated `EmailJobData` interface with tags field |
| UX-2 LOW | Day 14 preview text would render "undefined" if promo fails | Conditional: falls back to generic "20% off Pro" copy |
| UX-2 LOW | `getTemplateId(0)` returns `lifecycle-welcome` but registry uses `welcome` | Fixed: returns `'welcome'` for Day 0 (existing key) |
| UX-2 LOW | Layout `category` prop renders raw "onboarding" string | User-facing label is "Getting started sequence" (via CATEGORY_LABELS) |
| Validate-2 NIT | Plan says "46 templates" but there are 41 | Corrected to "41 templates" |
| **Iteration 3** | | |
| Senior-3 HIGH | Processor constructor missing lifecycleQueue for orphan processing | Added `@InjectQueue` injection to processor constructor |
| Senior-3 HIGH | `events.signIn` fires on every login, not just signup | Added `isNewUser` guard — only fires for new signups |
| Senior-3 HIGH | NotificationsService missing EventEmitter2 injection | Explicit instruction to add injection + import |
| Senior-3 MEDIUM | Circular dep risk with AccountModule | Changed to event-based: `account.deletion.confirmed` event |
| Senior-3 MEDIUM | Locale-dependent weekend detection | Changed to `getDay()` numeric check (locale-independent) |
| Senior-3 MEDIUM | `appConfig.internalApiSecret` not in any phase | Added Phase 1 step 5b with explicit appConfig addition |
| Senior-3 MEDIUM | Resend tags array structure in webhook | Plan correctly shows `(data.tags as Array<{name: string; value: string}>)` |
| Consumer-3 HIGH | `events.signIn` fires every login, GitHub OAuth orgId undefined | `isNewUser` guard + `if (!orgId) return` safety check |
| Consumer-3 MEDIUM | `usagePercent` hardcoded to 0 | Added `computeUsagePercent()` helper with plan limits |
| Consumer-3 MEDIUM | Next.js internal route publicly accessible | Removed intermediate route — direct server-to-server call from signIn event |
| UX-3 MEDIUM | Layout category prop renders raw "onboarding" | Pass human-readable "Getting started sequence" as category prop |
| Senior-3 NIT | Missing `isNull` import in drizzle-orm | Added to import statement |
| Consumer-3 NIT | Subtitle text inconsistency | Fixed: removed "TinyOps" from subtitles |
| **Codebase Audit** | | |
| Audit BUG | `events.signIn` trigger broken for both auth flows | Moved trigger to `jwt` callback where orgId is guaranteed |
| Audit BUG | Webhook handler regression (DB writes can fail all webhooks) | Wrapped lifecycle tracking in try/catch |
| Audit BUG | Internal secret timing attack + empty-string bypass | `crypto.timingSafeEqual()` + empty/short-secret rejection |
| Audit GAP | `batchDisableNonMandatory` doesn't emit category.disabled | Added explicit emit for onboarding category |
| Audit GAP | `confirmAccountDeletion` orgId can be null | Added null guard before emitting event |
| Audit INCONSISTENCY | appConfig getter syntax mismatch | Fixed to getter syntax |
| Audit SECURITY | QR-009 violation (empty catch on fetch) | Added `console.error` logging |
| Audit SECURITY | Orphan processor QR-001 near-violation (50 items) | Reduced to 10, batched DB updates via Promise.all |

---

## References

- Issue: [#479](https://github.com/Okekejr/tinyops/issues/479)
- Parent: [#451](https://github.com/Okekejr/tinyops/issues/451) (Launch distribution strategy)
- Business review: `.context/reviews/479-business-review.md`
- UX review: `.context/reviews/479-ux-review.md`
- Consumer review: `.context/reviews/479-consumer-review.md`
- Plan senior review (iter 1): `.context/reviews/479-plan-senior-review.md`
- Plan consumer review (iter 1): `.context/reviews/479-plan-consumer-review.md`
- Plan UX review (iter 1): `.context/reviews/479-plan-ux-review.md`
- Plan senior review (iter 2): `.context/reviews/479-plan-senior-review-iter2.md`
- Plan consumer review (iter 2): `.context/reviews/479-plan-consumer-review-iter2.md`
- Plan UX review (iter 2): `.context/reviews/479-plan-ux-review-iter2.md`
- Plan validation review (iter 2): `.context/reviews/479-plan-validate-review-iter2.md`
- Plan reviews (iter 3): `.context/reviews/479-plan-*-iter3.md`
- Final clean review (iter 4): `.context/reviews/479-plan-final-review-iter4.md`
- Codebase audit: `docs/context/audits/2026-05-14-lifecycle-plan-audit.md`
- Queue config: `apps/api/src/common/queue-config.ts`
- Email client: `packages/email/src/client.ts`
- Template registry: `packages/email/src/index.ts:119-161`
- Email queue service: `apps/api/src/modules/notifications/email-queue.service.ts`
- Notification categories: `packages/shared/src/constants/notification-categories.ts`
- Welcome template: `packages/email/src/templates/welcome.tsx`
- Resend webhook service: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
- Auth/signup: `apps/web/src/lib/auth.ts:130-145`
- Middleware: `apps/web/src/middleware.ts:43`
- Unsubscribe URL pattern: `apps/api/src/modules/pr-health/pr-health-digest.service.ts:313`
