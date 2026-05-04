## AI Context Summary

- **Purpose**: Fix broken PR links in digest emails and elevate the PR Health digest to production quality with unsubscribe, per-member delivery, severity indicators, progressive urgency, and improved layout
- **Use When**: Implementing issue #260 and all review findings
- **Key Components**: pr-health-digest.service.ts, pr-health-digest.tsx, pr-health.module.ts, pr-health-digest.worker.ts, Layout component, NotificationsService
- **Critical Dependencies**: NotificationsModule (for unsubscribe tokens), notificationPreferences table, orgMembers table, findings.url column, BullMQ @Processor pattern
- **Common Patterns**: Row/Column email layout (daily-digest.tsx), unsubscribe token generation (notifications.service.ts:602-643), digest member iteration (digest.processor.ts:122-126), @Processor/WorkerHost (pr-health-recovery.processor.ts)
- **Related Files**: pr-health-slack.service.ts (reference for correct URL/author usage), daily-digest.tsx (Row/Column pattern), styles.ts (color tokens), pr-health-digest.worker.ts (standalone worker to be replaced)

# PR Health Digest Email Fix and Enhancement (Issue #260)

## Skills To Be Used

- **manage-tests**: Use in Phase 1 and Phase 5 for unit and template tests

## Overview

The PR Health digest email hardcodes `url: undefined` for every finding (line 100 of `pr-health-digest.service.ts`), breaking all PR links. Beyond the one-line fix, three independent reviews (business, UX, consumer) identified that the digest is also missing unsubscribe support, per-member delivery, author attribution, severity indicators, truncation disclosure, progressive urgency styling, and an empty-state message. This plan addresses all findings in seven phases.

## Current State Analysis

### The Bug
`pr-health-digest.service.ts:100` sets `url: undefined` instead of `url: f.url`. The email template at `pr-health-digest.tsx:72-78` already has correct conditional link rendering but never receives a URL.

### Key Discoveries
- `findings.url` is a `varchar(1000)` nullable column (`findings.ts:28`). Data exists; it's just not passed through.
- The Slack service correctly uses `finding.url` at `pr-health-slack.service.ts:36,76` proving the data is populated.
- The `sendTemplateEmail` function already supports `unsubscribeUrl` (`client.ts:28-30`) and sets proper `List-Unsubscribe` headers (`client.ts:50-53`).
- Token generation exists at `notifications.service.ts:602-643` via `getOrCreateUnsubscribeToken()`.
- The Layout component already accepts `unsubscribeUrl`, `category`, `orgName`, `roleName`, and `frequencyOptions` props (`layout.tsx:23-31`).
- Per-member digest delivery is implemented in `digest.processor.ts:122-126` and can be adapted.
- The `notificationPreferences` table has per-user `emailEnabled` and `emailFrequency` columns per category, with `pr_health` defaulting to `{ emailEnabled: true, emailFrequency: 'daily_digest' }`.
- The daily-digest template uses a Row/Column layout with severity dots (`daily-digest.tsx:92-124`) that is superior to the AlertBox span approach.
- `SCORE_WEIGHTS` maps rules to weights: `stale_pr: 3`, `oversized_pr: 2`, `missing_tests: 2` (`pr-health-pack.ts:3-7`).
- The `Issue` interface in the template only has `title`, `detail`, `url?` (`pr-health-digest.tsx:10-14`). It needs `severity` fields.
- **The standalone worker at `apps/api/src/workers/pr-health-digest.worker.ts:7` uses `new PrHealthDigestService()` bypassing NestJS DI.** This must be converted to the `@Processor`/`WorkerHost` pattern before constructor injection can work.
- The `frequencyOptions` pattern for inline frequency toggles exists at `notifications.service.ts:198-209` and should be replicated.
- The subject line at `pr-health-digest.service.ts:84` uses an em-dash (`—`), violating brand guidelines.

## What We're NOT Doing

- Database migrations (all needed columns already exist)
- Modifying the Slack digest service
- Changing the health score calculation algorithm
- Redesigning the MetricRow or repo section of the email
- Adding trend comparison / score delta (requires historical score storage that doesn't exist)
- Adding dashboard URL query param handling on the frontend (links go to `/dashboard/pr-health` without per-PR filtering until that frontend work is done)

## Implementation Approach

Seven phases, each independently testable. Phase 1 is the critical bug fix. Phase 2 converts the standalone worker to the NestJS `@Processor` pattern (required before DI works). Phases 3-7 build on each other but can each be verified in isolation via the React Email dev server (`packages/email`).

---

## Phase 1: Fix Broken PR Links + Subject Line (The Bug)

### Overview
Fix the core bug: pass `f.url` with a fallback URL to the email template. Also fix the em-dash in the subject line per brand guidelines.

### Implementation

#### 1. Fix URL mapping in digest service
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Line 100 -- replace `url: undefined` with `url: f.url || \`https://github.com/${repo}/pull/${f.prNumber}\``

```typescript
// Before (line 97-101):
issues: activeFindings.slice(0, 5).map((f) => ({
  title: `PR #${f.prNumber} ${f.prTitle}`,
  detail: f.detail,
  url: undefined,
})),

// After:
issues: activeFindings.slice(0, 5).map((f) => ({
  title: `PR #${f.prNumber} ${f.prTitle}`,
  detail: f.detail,
  url: f.url || `https://github.com/${repo}/pull/${f.prNumber}`,
})),
```

The fallback URL handles edge cases where `f.url` is null in the database (legacy data or partial scans). The `repo` variable is already in scope as the function parameter and contains the full `owner/repo` string.

#### 2. Fix em-dash in subject line
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Lines 83-85 -- replace em-dash with colon, add contextual urgency

```typescript
// Before:
const subject = activeFindings.length > 0
  ? `PR Health Report — ${activeFindings.length} issue${activeFindings.length !== 1 ? 's' : ''} in ${repo}`
  : `PR Health Report — ${repo} is healthy`;

// After:
const subject = score < 70
  ? `PR Health: Score dropped to ${score}%. Action needed`
  : activeFindings.length > 0
    ? `PR Health: ${activeFindings.length} issue${activeFindings.length !== 1 ? 's' : ''} need attention (${score}%)`
    : `PR Health: All clear (${score}%)`;
```

This removes the em-dash, adds the score for inbox triage, and varies urgency language based on severity. Note: the subject uses `< 70` for "Action needed" while the email body urgency styling (Phase 6) uses `< 60` for danger and `< 80` for warning. This is intentional: the subject is more aggressive to drive inbox opens, while the body provides nuanced visual gradation to prevent alarm fatigue. A score of 65 gets "Action needed" subject but amber (not red) body styling, which is appropriate.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- `pr-health-digest.service` issue mapping: verify URL is passed through from finding data
- `pr-health-digest.service` fallback URL: verify URL is constructed from repo + prNumber when `f.url` is null
- Verify subject line uses colon format, not em-dash
- Verify subject varies by score threshold

#### Template Tests
- Existing `templates.test.tsx` validates no `>undefined<` in rendered HTML. PreviewProps already include URLs (lines 119-122), so this test passes. The bug was in the service layer, not the template.

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email test` passes (no undefined values in rendered HTML)
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] Template renders with clickable links in React Email dev server

#### Manual Verification
- [ ] Preview email in React Email dev server shows clickable PR titles
- [ ] Clicking a PR link navigates to the correct GitHub PR URL

---

## Phase 2: Convert Standalone Worker to @Processor Pattern

### Overview
The standalone worker at `apps/api/src/workers/pr-health-digest.worker.ts` uses `new PrHealthDigestService()`, bypassing NestJS dependency injection. This blocks all subsequent phases that add constructor-injected dependencies. Convert to the `@Processor`/`WorkerHost` pattern used by every other processor in the codebase (e.g., `pr-health-recovery.processor.ts`, `digest.processor.ts`).

### Implementation

#### 1. Create NestJS processor class
**File**: `apps/api/src/modules/pr-health/pr-health-digest.processor.ts` (new file)
**Changes**: Create a `@Processor` class following the `pr-health-recovery.processor.ts` pattern

```typescript
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { PrHealthDigestService } from './pr-health-digest.service';
import { logger } from '../../common/logger';

@Processor('pr-health-digest', { concurrency: 1 })
export class PrHealthDigestProcessor extends WorkerHost {
  constructor(private readonly digestService: PrHealthDigestService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    logger.info('Running PR Health daily digest');
    const result = await this.digestService.sendDigestsForAllOrgs();
    logger.info({ processed: result.processed }, 'PR Health digest complete');
  }
}
```

#### 2. Create NestJS scheduler class
**File**: `apps/api/src/modules/pr-health/pr-health-digest.scheduler.ts` (new file)
**Changes**: Create a scheduler following the `pr-health-recovery.scheduler.ts` pattern

```typescript
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { logger } from '../../common/logger';

@Injectable()
export class PrHealthDigestScheduler implements OnModuleInit {
  constructor(@InjectQueue('pr-health-digest') private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    const existing = await this.queue.getRepeatableJobs();
    for (const job of existing) {
      if (job.name === 'daily-digest') {
        await this.queue.removeRepeatableByKey(job.key);
      }
    }

    await this.queue.add('daily-digest', {}, {
      repeat: { pattern: '0 9 * * *' },
      removeOnComplete: { count: 7 },
      removeOnFail: { count: 14 },
    });

    logger.info('PR Health digest scheduler registered (daily at 9 AM UTC)');
  }
}
```

#### 3. Register in PrHealthModule
**File**: `apps/api/src/modules/pr-health/pr-health.module.ts`
**Changes**: Add BullMQ queue registration, processor, and scheduler

```typescript
import { PrHealthDigestProcessor } from './pr-health-digest.processor';
import { PrHealthDigestScheduler } from './pr-health-digest.scheduler';

@Module({
  imports: [
    IntegrationsModule,
    RulesModule,
    OrganizationsModule,
    EventEmitterModule,
    BullModule.registerQueue(
      { name: 'pr-health-recovery' },
      { name: 'pr-health-digest' },
    ),
  ],
  // ...
  providers: [
    PrHealthService,
    PrHealthSlackService,
    PrHealthDigestService,
    PrHealthDigestProcessor,
    PrHealthDigestScheduler,
    PrHealthRecoveryProcessor,
    PrHealthRecoveryScheduler,
  ],
  exports: [PrHealthService, PrHealthSlackService, PrHealthDigestService],
})
```

#### 4. Delete standalone worker
**File**: `apps/api/src/workers/pr-health-digest.worker.ts`
**Changes**: Delete this file entirely. Verify no other file imports `createPrHealthDigestWorker` (confirmed: no imports found via grep).

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- Verify `PrHealthDigestProcessor.process()` calls `digestService.sendDigestsForAllOrgs()`
- Verify scheduler creates repeatable job with correct cron pattern

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] No references to `createPrHealthDigestWorker` remain in the codebase
- [ ] `PrHealthDigestProcessor` is registered in `PrHealthModule`

#### Manual Verification
- [ ] Application starts without errors
- [ ] BullMQ dashboard shows `pr-health-digest` queue with repeatable job

---

## Phase 3: Add Unsubscribe Support + Author Attribution + Truncation Disclosure + Org Context + Frequency Options

### Overview
Pass unsubscribe URL, frequency options, and org context to the email template (CAN-SPAM compliance). Add author info to each finding. Show truncation count when issues exceed 5. Make unsubscribe token generation a hard gate (no token = don't send).

### Implementation

#### 1. Import NotificationsService and inject into digest service
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add constructor injection for `NotificationsService`, import it

```typescript
import { Injectable } from '@nestjs/common';
import { getDb, rules, findings, organizations, users, orgMembers, notificationPreferences } from '@tinyops/db';
import { eq, and, gt } from 'drizzle-orm';
import { PR_HEALTH_PACK_ID, SCORE_WEIGHTS } from '@tinyops/shared';
import { sendTemplateEmail } from '@tinyops/email';
import type { Finding } from '@tinyops/shared';
import { appConfig } from '../../common/app-config';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class PrHealthDigestService {
  constructor(private readonly notificationsService: NotificationsService) {}
  // ...
}
```

#### 2. Import NotificationsModule in PrHealthModule
**File**: `apps/api/src/modules/pr-health/pr-health.module.ts`
**Changes**: Add `NotificationsModule` to imports

```typescript
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    IntegrationsModule,
    RulesModule,
    OrganizationsModule,
    NotificationsModule,
    EventEmitterModule,
    BullModule.registerQueue(
      { name: 'pr-health-recovery' },
      { name: 'pr-health-digest' },
    ),
  ],
  // ...
})
```

#### 3. Expand org query to include name
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add `organizations.name` to the org select (line 71)

```typescript
const [org] = await db
  .select({ id: organizations.id, ownerId: organizations.ownerId, name: organizations.name })
  .from(organizations)
  .where(eq(organizations.id, orgId));
```

#### 4. Generate unsubscribe token as a hard gate and build frequency options
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: In `sendDigestForOrg()`, generate token before sending. If token generation fails, skip this recipient (log warning, do not send without unsubscribe). Build frequency options for inline footer toggles.

```typescript
let unsubscribeToken: string;
try {
  unsubscribeToken = await this.notificationsService.getOrCreateUnsubscribeToken(
    org.ownerId,
    orgId,
  );
} catch (err) {
  logger.warn({ orgId, err: String(err) }, 'Failed to generate unsubscribe token, skipping digest');
  return;
}

const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}`;
const apiBaseUrl = appConfig.apiUrl;
const frequencyOptions = {
  current: 'daily_digest' as const,
  immediateUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/immediate`,
  digestUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/daily_digest`,
  disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health`,
};

await sendTemplateEmail({
  to: owner.email,
  subject,
  templateId: 'pr-health-digest',
  unsubscribeUrl,
  data: {
    // ... existing data ...
    unsubscribeUrl,
    frequencyOptions,
    orgName: org.name,
  },
});
```

#### 5. Add author to issue mapping (without `@` prefix to avoid false clickable affordance)
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Include `f.author` in the issue detail string. Use plain name without `@` prefix since it's not a clickable mention in email context.

```typescript
issues: displayIssues.map((f) => ({
  title: `PR #${f.prNumber} ${f.prTitle}`,
  detail: `${f.detail ?? ''}${f.author ? ` by ${f.author}` : ''}`.trim(),
  url: f.url || `https://github.com/${repo}/pull/${f.prNumber}`,
})),
```

Note: `f.detail` is nullable (`text('detail')` in schema without `.notNull()`). Without `?? ''`, JavaScript template literal coercion would produce the string `"null"`. The `.trim()` handles the edge case where detail is null and author is also absent (prevents empty string with trailing space).

#### 6. Add truncation disclosure to template data
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Pass `overflowCount` when there are more than 5 issues

```typescript
const displayIssues = activeFindings.slice(0, 5);
const overflowCount = Math.max(0, activeFindings.length - 5);

// In data:
issues: displayIssues.map((f) => ({ ... })),
overflowCount,
```

#### 7. Update template props for overflow, orgName, frequencyOptions
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Add `overflowCount`, `orgName`, and `frequencyOptions` to `PrHealthDigestProps`. Pass `orgName` and `frequencyOptions` to Layout.

```typescript
import type { FrequencyOptions } from '../components/layout';

export interface PrHealthDigestProps {
  // ... existing props ...
  overflowCount?: number;
  orgName?: string;
  roleName?: string;
  frequencyOptions?: {
    current: 'immediate' | 'daily_digest';
    immediateUrl: string;
    digestUrl: string;
    disableUrl: string;
  } | null;
}
```

In the Layout wrapper (note: `roleName` is required alongside `orgName` for the "You're receiving this because..." footer text at `layout.tsx:96-99`):

```typescript
<Layout
  preview={`${healthScore}% health score. ${issueCount} issue${issueCount !== 1 ? 's' : ''} detected.`}
  unsubscribeUrl={unsubscribeUrl}
  category="PR Health digest"
  orgName={orgName}
  roleName={roleName}
  frequencyOptions={frequencyOptions}
>
```

After the issues section, render overflow:

```typescript
{(overflowCount ?? 0) > 0 && (
  <Text style={{ ...text.caption, margin: '4px 0 0 0' }}>
    <Link
      href={`${appUrl}/dashboard/pr-health`}
      style={{ color: colors.accentText, textDecoration: 'underline' }}
    >
      Plus {overflowCount} more. View all in dashboard
    </Link>
  </Text>
)}
```

#### 8. Export FrequencyOptions type from layout (DO THIS BEFORE step 7)
**File**: `packages/email/src/components/layout.tsx`
**Changes**: Add `export` keyword to the existing `FrequencyOptions` interface (line 16) so the template can import it. This must be done before step 7's `import type { FrequencyOptions }` will compile.

```typescript
export interface FrequencyOptions {
  current: 'immediate' | 'daily_digest';
  immediateUrl: string;
  digestUrl: string;
  disableUrl: string;
}
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- Verify `unsubscribeUrl` is constructed and passed to `sendTemplateEmail`
- Verify email is NOT sent when token generation fails (hard gate)
- Verify `frequencyOptions` URLs use correct category and token
- Verify `orgName` is passed from org query
- Verify author appears in issue detail when present (without `@` prefix)
- Verify author is omitted when null
- Verify `overflowCount` is 0 when <= 5 findings, and correct when > 5

#### Template Tests
- Render with `overflowCount: 3` -- verify "Plus 3 more" text appears
- Render with `overflowCount: 0` -- verify no overflow text
- Render with `unsubscribeUrl` -- verify "Manage preferences" link appears
- Render with `frequencyOptions` -- verify inline frequency toggle links in footer
- Render with `orgName` -- verify org context text in footer

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email test` passes
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] Template renders unsubscribe link in footer
- [ ] Template renders frequency toggle links in footer

#### Manual Verification
- [ ] Email footer shows "Manage preferences" and "Unsubscribe from PR Health digest" links
- [ ] Email footer shows "Receive PR Health digest: Immediate | Daily | Never" toggle links
- [ ] Email footer shows org context ("You're receiving this because you're [role] of [org]")
- [ ] Overflow text appears when issues exceed 5
- [ ] Author names appear in issue details without `@` prefix

---

## Phase 4: Replace AlertBox with Row/Column Layout + Severity Indicators

### Overview
Replace the AlertBox span-based rendering with the Row/Column layout pattern from `daily-digest.tsx`. Add severity dot colors per rule type. Improve mobile tap targets with expanded line-height and padding. Use middle dot (`·`) separator for brand consistency with the existing repo section.

### Implementation

#### 1. Extend Issue interface with severity
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Add `severity` optional field to `Issue`

```typescript
interface Issue {
  title: string;
  detail: string;
  url?: string;
  severity?: string;
}
```

#### 2. Add severity dot color map
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Add severity color mapping (same as daily-digest pattern)

```typescript
const SEVERITY_DOT_COLORS: Record<string, string> = {
  danger: '#ef4444',
  warning: '#f59e0b',
  info: '#60a5fa',
  success: '#34d399',
};
```

#### 3. Replace AlertBox issues section with Row/Column layout
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Replace lines 68-84 (AlertBox block) with Row/Column layout modeled on `daily-digest.tsx:92-124`. Use middle dot (`·`) separator matching the repo section pattern at line 98. Increase `marginBottom` to `12px` and add `padding: '4px 0'` on links for mobile tap targets.

Import `Row` and `Column` from `@react-email/components` (line 1).

```typescript
import { Text, Link, Section, Row, Column } from '@react-email/components';
```

Replace the AlertBox section:

```typescript
{issues.length > 0 && (
  <Section style={{ margin: '24px 0' }}>
    <Text style={{ ...text.h3, margin: '0 0 12px 0' }}>
      {issues.length} issue{issues.length !== 1 ? 's' : ''} need attention
    </Text>
    {issues.map((issue, i) => {
      const dotColor = SEVERITY_DOT_COLORS[issue.severity ?? 'warning'] ?? SEVERITY_DOT_COLORS.warning;
      return (
        <Row key={i} style={{ marginBottom: '12px' }}>
          <Column style={{ width: '16px', verticalAlign: 'top', paddingTop: '4px' }}>
            <Text style={{ margin: 0, fontSize: '10px', lineHeight: '22px', color: dotColor }}>
              {'●'}
            </Text>
          </Column>
          <Column style={{ paddingLeft: '4px' }}>
            <Text style={{ ...text.bodySmall, margin: 0, lineHeight: '22px' }}>
              {issue.url ? (
                <Link
                  href={issue.url}
                  style={{
                    color: colors.accentText,
                    textDecoration: 'underline',
                    display: 'inline-block',
                    padding: '4px 0',
                  }}
                >
                  {issue.title}
                </Link>
              ) : (
                <span style={{ color: colors.textPrimary }}>{issue.title}</span>
              )}
              {issue.detail && (
                <>
                  {' · '}
                  <span style={{ color: colors.textSecondary }}>
                    {issue.detail}
                  </span>
                </>
              )}
            </Text>
          </Column>
        </Row>
      );
    })}
    {(overflowCount ?? 0) > 0 && (
      <Text style={{ ...text.caption, margin: '4px 0 0 0' }}>
        <Link
          href={`${appUrl}/dashboard/pr-health`}
          style={{ color: colors.accentText, textDecoration: 'underline' }}
        >
          Plus {overflowCount} more. View all in dashboard
        </Link>
      </Text>
    )}
  </Section>
)}
```

Separator note: The middle dot (`·`) is an intentional divergence from `daily-digest.tsx:115` which uses an em-dash (`—`). The middle dot matches the existing repo section separator in this same template (`pr-health-digest.tsx:98`: `{repo.healthPercent}% health · {repo.prCount} PRs merged`) for internal consistency, and avoids the em-dash which violates brand guidelines. The daily-digest template can be aligned to middle dot in a follow-up if cross-template consistency is desired.

Mobile tap target notes:
- `marginBottom: '12px'` between rows (up from `8px`) provides touch separation
- `lineHeight: '22px'` on text increases vertical tap area
- `padding: '4px 0'` on link gives effective tap height of ~30px
- `paddingTop: '4px'` on dot column aligns with the expanded link area

#### 4. Pass severity from service
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add `severity` to issue mapping

```typescript
const RULE_SEVERITY: Record<string, string> = {
  stale_pr: 'danger',
  oversized_pr: 'warning',
  missing_tests: 'warning',
};

issues: displayIssues.map((f) => ({
  title: `PR #${f.prNumber} ${f.prTitle}`,
  detail: `${f.detail ?? ''}${f.author ? ` by ${f.author}` : ''}`.trim(),
  url: f.url || `https://github.com/${repo}/pull/${f.prNumber}`,
  severity: RULE_SEVERITY[f.rule] ?? 'warning',
})),
```

#### 5. Remove AlertBox import
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Remove `AlertBox` from imports since it's no longer used.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- Verify `severity` field is mapped correctly per rule type (stale_pr -> danger, oversized_pr -> warning, missing_tests -> warning)

#### Template Tests
- Render template and verify AlertBox component is not in rendered output
- Verify severity dot elements render with correct colors
- Verify Row/Column structure renders per issue
- Verify middle dot separator (`·`) is used between title and detail

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email test` passes
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] AlertBox is not imported in pr-health-digest.tsx

#### Manual Verification
- [ ] React Email dev server shows Row/Column layout with severity dots
- [ ] Red dots for stale PRs, amber dots for oversized/missing tests
- [ ] Each issue row has adequate tap target spacing on mobile preview
- [ ] Overflow message appears correctly positioned below issues
- [ ] Verify rendered HTML in a cross-client preview (Litmus or Email on Acid) for Outlook 2019 and Gmail

---

## Phase 5: Per-Member Delivery with Notification Preferences

### Overview
Send the PR Health digest to all org members who have email enabled for the `pr_health` category with `emailFrequency: 'daily_digest'`, not just the org owner. Includes per-member error isolation and deduplication guard.

### Implementation

#### 1. Refactor sendDigestForOrg to send to all eligible members
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Replace the owner-only query with a member query, filter by notification preferences (both `emailEnabled` AND `emailFrequency`). Wrap each member in try/catch for error isolation (matching `digest.processor.ts:130-137`). Make unsubscribe token a hard gate per member. Build per-member frequency options.

Replace the current owner lookup (lines 70-80) with:

```typescript
const members = await db
  .select({ userId: orgMembers.userId, email: users.email, name: users.name, role: orgMembers.role })
  .from(orgMembers)
  .innerJoin(users, eq(users.id, orgMembers.userId))
  .where(eq(orgMembers.orgId, orgId));

if (members.length === 0) return;

const memberPrefs = await db
  .select({
    userId: notificationPreferences.userId,
    emailEnabled: notificationPreferences.emailEnabled,
    emailFrequency: notificationPreferences.emailFrequency,
  })
  .from(notificationPreferences)
  .where(
    and(
      eq(notificationPreferences.orgId, orgId),
      eq(notificationPreferences.category, 'pr_health'),
    ),
  );

const prefsMap = new Map(memberPrefs.map((p) => [p.userId, p]));

for (const member of members) {
  try {
    const pref = prefsMap.get(member.userId);
    const emailEnabled = pref?.emailEnabled ?? true;
    const emailFrequency = pref?.emailFrequency ?? 'daily_digest';
    if (!emailEnabled || emailFrequency !== 'daily_digest' || !member.email) continue;

    let unsubscribeToken: string;
    try {
      unsubscribeToken = await this.notificationsService.getOrCreateUnsubscribeToken(
        member.userId,
        orgId,
      );
    } catch (err) {
      logger.warn({ userId: member.userId, orgId, err: String(err) }, 'Failed to generate unsubscribe token, skipping member');
      continue;
    }

    const unsubscribeUrl = `${appConfig.frontendUrl}/unsubscribe/${unsubscribeToken}`;
    const apiBaseUrl = appConfig.apiUrl;
    const memberFreqOptions = {
      current: emailFrequency as 'immediate' | 'daily_digest',
      immediateUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/immediate`,
      digestUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health/frequency/daily_digest`,
      disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/pr_health`,
    };

    await sendTemplateEmail({
      to: member.email,
      subject,
      templateId: 'pr-health-digest',
      unsubscribeUrl,
      data: {
        firstName: member.name?.split(' ')[0] || 'there',
        date: new Date().toLocaleDateString('en-US', { dateStyle: 'long' }),
        healthScore: score,
        mergedCount: resolvedCount,
        issueCount: activeFindings.length,
        issues: displayIssues.map((f) => ({
          title: `PR #${f.prNumber} ${f.prTitle}`,
          detail: `${f.detail ?? ''}${f.author ? ` by ${f.author}` : ''}`.trim(),
          url: f.url || `https://github.com/${repo}/pull/${f.prNumber}`,
          severity: RULE_SEVERITY[f.rule] ?? 'warning',
        })),
        overflowCount,
        repos: [{ name: repo, healthPercent: score, prCount: allPrNumbers.size }],
        appUrl: appConfig.frontendUrl,
        unsubscribeUrl,
        frequencyOptions: memberFreqOptions,
        orgName: org.name,
        roleName: member.role,
      },
    });
  } catch (err) {
    logger.warn(
      { userId: member.userId, orgId, err: String(err) },
      'PR Health digest failed for member, skipping',
    );
  }
}
```

Key design decisions:
- **`emailFrequency` filter**: Members with `emailFrequency: 'immediate'` are skipped since they get real-time alerts from the general notification system, preventing duplicate delivery.
- **Per-member try/catch**: Matching `digest.processor.ts:130-137`. If one member's email fails, the rest still get their digest.
- **Unsubscribe as hard gate**: If token generation fails for a member, that member is skipped (not sent without unsubscribe). This ensures CAN-SPAM compliance and email deliverability.
- **`roleName` passed to Layout**: The member's role (`member.role`) is passed so the Layout footer renders "You're receiving this because you're [role] of [orgName]" (`layout.tsx:96-99`). Both `orgName` and `roleName` must be present for this line to render.

#### 2. Add notificationPreferences import
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Add `notificationPreferences` to the `@tinyops/db` import (already shown in Phase 3 step 1).

#### 3. Add deduplication guard using `lastAlertedAt`
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: At the top of `sendDigestForOrg()`, after fetching active findings, check if all active findings were already alerted within the last 20 hours (buffer for timezone edge cases). If so, skip the org. After sending all emails, update `lastAlertedAt` on all active findings. Uses the existing `lastAlertedAt` column (`findings.ts:33`) with no additional infrastructure.

```typescript
const recentlyAlerted = activeFindings.length > 0 && activeFindings.every(
  (f) => f.lastAlertedAt && new Date(f.lastAlertedAt).getTime() > Date.now() - 20 * 60 * 60 * 1000,
);
if (recentlyAlerted) return;

// ... (rest of sendDigestForOrg logic) ...

// After sending all member emails:
await db
  .update(findings)
  .set({ lastAlertedAt: new Date() })
  .where(
    and(
      eq(findings.orgId, orgId),
      eq(findings.repo, repo),
      eq(findings.status, 'active'),
    ),
  );
```

For findings with `lastAlertedAt: null` (never alerted), the `every()` check evaluates to false, so they are NOT skipped. This correctly ensures first-time findings always trigger a digest.

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- Verify all org members with `emailEnabled: true` and `emailFrequency: 'daily_digest'` (or default) receive the email
- Verify members with `emailEnabled: false` for `pr_health` are skipped
- Verify members with `emailFrequency: 'immediate'` for `pr_health` are skipped (no duplicate delivery)
- Verify members with no preference record still receive (defaults to enabled + daily_digest)
- Verify members without email addresses are skipped
- Verify one member's failure does not prevent other members from receiving
- Verify deduplication: calling `sendDigestForOrg` twice in the same day only sends once

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api typecheck` passes
- [ ] Unit tests pass for member filtering, error isolation, and deduplication logic

#### Manual Verification
- [ ] Adding a second user to an org and triggering a digest results in both users receiving emails
- [ ] Disabling `pr_health` email in notification preferences stops the digest for that user
- [ ] Switching to `immediate` frequency stops digest delivery for that user
- [ ] If one member's email send fails, other members still receive their digest

---

## Phase 6: Progressive Urgency Styling + Empty State

### Overview
Vary the email's visual treatment based on health score. Healthy repos get a minimal, positive message with metric context. Degraded repos get the issue list with severity indicators. Critical repos get escalated danger styling. Extract the issues section into a named component (no IIFE in JSX).

### Implementation

#### 1. Add score-based severity function
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Derive a top-level `scoreSeverity` from the health score. Thresholds: `< 60 = danger`, `< 80 = warning`, `>= 80 = info`. These are lower than the metric color thresholds (70/90) to prevent alarm fatigue; the metric color already signals "attention" while the section wrapper only escalates for truly degraded/critical states.

```typescript
function scoreSeverity(score: number): 'danger' | 'warning' | 'info' {
  if (score < 60) return 'danger';
  if (score < 80) return 'warning';
  return 'info';
}
```

#### 2. Extract IssuesSection component
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Extract the issues rendering into a named component instead of using an IIFE in JSX.

```typescript
function IssuesSection({
  issues,
  healthScore,
  overflowCount,
  appUrl,
}: {
  issues: Issue[];
  healthScore: number;
  overflowCount?: number;
  appUrl: string;
}) {
  const severity = scoreSeverity(healthScore);
  const borderColor = severity === 'danger' ? colors.danger : severity === 'warning' ? colors.warning : colors.border;
  const bgColor = severity === 'danger' ? colors.dangerBg : severity === 'warning' ? colors.warningBg : 'transparent';
  const titleColor = severity === 'danger' ? colors.danger : severity === 'warning' ? colors.warning : colors.textSecondary;
  const icon = severity === 'danger' ? '✕' : '⚠';

  return (
    <Section style={{
      margin: '24px 0',
      padding: '16px 20px',
      borderRadius: '8px',
      border: `1px solid ${borderColor}`,
      backgroundColor: bgColor,
    }}>
      <Text style={{ ...text.h3, margin: '0 0 12px 0', color: titleColor }}>
        {icon}{'  '}
        {issues.length} issue{issues.length !== 1 ? 's' : ''} need attention
      </Text>
      {/* Row/Column issue list from Phase 4 */}
      {(overflowCount ?? 0) > 0 && (
        <Text style={{ ...text.caption, margin: '4px 0 0 0' }}>
          <Link
            href={`${appUrl}/dashboard/pr-health`}
            style={{ color: colors.accentText, textDecoration: 'underline' }}
          >
            Plus {overflowCount} more. View all in dashboard
          </Link>
        </Text>
      )}
    </Section>
  );
}
```

Note on Outlook compatibility: `border-radius: '8px'` degrades gracefully to square corners in Outlook Windows (2003-2019). The `Section` renders as a `<table>`, so `border` and `backgroundColor` are well-supported. No additional fallbacks needed.

#### 3. Add empty-state positive reinforcement with metric context
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: When `issues.length === 0`, show a success message including the number of PRs evaluated.

```typescript
{issues.length === 0 && (
  <Section style={{
    margin: '24px 0',
    padding: '16px 20px',
    borderRadius: '8px',
    border: `1px solid ${colors.success}`,
    backgroundColor: colors.successBg,
  }}>
    <Text style={{ ...text.body, margin: 0, color: colors.success }}>
      All clear. {mergedCount} PR{mergedCount !== 1 ? 's' : ''} merged, 0 issues detected. Your team is shipping clean.
    </Text>
  </Section>
)}
```

#### 4. Update PreviewProps for testing all states
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Keep existing PreviewProps (shows warning state with score 84, 3 issues). To test other states, change `healthScore` and `issues`.

### Tests (write alongside implementation -- TDD)

#### Template Tests
- Render with `healthScore: 95`, `issues: []`, `mergedCount: 12` -- verify success message "All clear. 12 PRs merged, 0 issues detected."
- Render with `healthScore: 75`, `issues: [...]` -- verify warning styling (amber border)
- Render with `healthScore: 55`, `issues: [...]` -- verify danger styling (red border, X icon)
- Render with `healthScore: 85`, `issues: [...]` -- verify info/neutral styling (default border, no escalation)
- Verify `IssuesSection` renders as named component (no IIFE)

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email test` passes
- [ ] TypeScript compiles cleanly

#### Manual Verification
- [ ] React Email dev server: healthy state shows green success message with PR count
- [ ] React Email dev server: warning state (score < 80) shows amber border and warning icon
- [ ] React Email dev server: critical state (score < 60) shows red border and X icon
- [ ] React Email dev server: score 85 with issues uses neutral border (no escalation)
- [ ] Visual density increases with severity (healthy is minimal, critical is prominent)

---

## Phase 7: Group Issues by Rule Type

### Overview
Instead of a flat list, group findings by rule type with subheadings. This makes the digest scannable when there are multiple finding types. Cap per-group items when there are 3+ groups to prevent pushing the CTA below the fold on mobile.

### Implementation

#### 1. Add grouped issues to service data
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
**Changes**: Group findings by rule, with labels matching the Slack service's `ruleLabels`

```typescript
const RULE_LABELS: Record<string, string> = {
  stale_pr: 'Stale PRs',
  oversized_pr: 'Oversized PRs',
  missing_tests: 'Missing Tests',
};

const grouped = new Map<string, typeof displayIssues>();
for (const f of displayIssues) {
  const group = grouped.get(f.rule) ?? [];
  group.push(f);
  grouped.set(f.rule, group);
}

const issueGroups = [...grouped.entries()].map(([rule, items]) => ({
  label: RULE_LABELS[rule] ?? rule,
  severity: RULE_SEVERITY[rule] ?? 'warning',
  issues: items.map((f) => ({
    title: `PR #${f.prNumber} ${f.prTitle}`,
    detail: `${f.detail ?? ''}${f.author ? ` by ${f.author}` : ''}`.trim(),
    url: f.url || `https://github.com/${repo}/pull/${f.prNumber}`,
    severity: RULE_SEVERITY[f.rule] ?? 'warning',
  })),
}));
```

#### 2. Update template interface for grouped issues
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Add `IssueGroup` interface and `issueGroups` prop alongside existing `issues` (backward compatible)

```typescript
interface IssueGroup {
  label: string;
  severity: string;
  issues: Issue[];
}

export interface PrHealthDigestProps {
  // ... existing props ...
  issueGroups?: IssueGroup[];
}
```

#### 3. Render grouped issues with subheadings
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: When `issueGroups` is present and non-empty, render grouped layout. Fall back to flat `issues` for backward compatibility. Cap at 2 items per group when there are 3+ groups.

```typescript
{(issueGroups ?? []).length > 0
  ? issueGroups!.map((group, gi) => {
      const maxPerGroup = issueGroups!.length >= 3 ? 2 : group.issues.length;
      const displayItems = group.issues.slice(0, maxPerGroup);
      const groupOverflow = group.issues.length - maxPerGroup;
      return (
        <Section key={gi} style={{ marginBottom: gi < issueGroups!.length - 1 ? '16px' : '0' }}>
          <Text style={{
            ...text.bodySmall,
            margin: '0 0 8px 0',
            fontWeight: 500,
            color: SEVERITY_DOT_COLORS[group.severity] ?? colors.textSecondary,
          }}>
            {group.label} ({group.issues.length})
          </Text>
          {displayItems.map((issue, i) => (
            /* Row/Column per issue -- same as Phase 4 */
          ))}
          {groupOverflow > 0 && (
            <Text style={{ ...text.caption, margin: '4px 0 0 16px' }}>
              +{groupOverflow} more
            </Text>
          )}
        </Section>
      );
    })
  : issues.map((issue, i) => (
      /* Flat Row/Column fallback -- same as Phase 4 */
    ))
}
```

#### 4. Update PreviewProps for grouped display
**File**: `packages/email/src/templates/pr-health-digest.tsx`
**Changes**: Add `issueGroups` to PreviewProps

```typescript
PrHealthDigest.PreviewProps = {
  // ... existing props ...
  issueGroups: [
    {
      label: 'Stale PRs',
      severity: 'danger',
      issues: [
        { title: 'PR #42 has been open for 6 days', detail: 'tinyops/api-gateway by alice', url: 'https://github.com/tinyops/api-gateway/pull/42', severity: 'danger' },
      ],
    },
    {
      label: 'Oversized PRs',
      severity: 'warning',
      issues: [
        { title: 'PR #56 has 847 lines changed', detail: 'Consider splitting by bob', url: 'https://github.com/tinyops/web/pull/56', severity: 'warning' },
      ],
    },
    {
      label: 'Missing Tests',
      severity: 'warning',
      issues: [
        { title: 'PR #38 has no test files changed', detail: 'tinyops/shared by carol', url: 'https://github.com/tinyops/shared/pull/38', severity: 'warning' },
      ],
    },
  ],
};
```

### Tests (write alongside implementation -- TDD)

#### Unit Tests
- Verify grouping logic produces correct groups from mixed findings
- Verify group labels match RULE_LABELS map
- Verify single-rule findings produce one group

#### Template Tests
- Render with `issueGroups` -- verify subheadings appear per group
- Render without `issueGroups` -- verify flat `issues` fallback works
- Render with empty `issueGroups` -- verify no crash
- Render with 3 groups of 3+ items each -- verify per-group cap of 2 with "+N more" overflow

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email test` passes
- [ ] `pnpm --filter @tinyops/api typecheck` passes

#### Manual Verification
- [ ] React Email dev server shows grouped issues with "Stale PRs (1)", "Oversized PRs (1)", etc.
- [ ] Each group has its own subheading with the correct severity color
- [ ] Removing `issueGroups` prop falls back to flat list rendering
- [ ] With 3+ groups, each group is capped at 2 items with "+N more" overflow text
- [ ] CTA button ("View full report") is visible without scrolling on 375px mobile preview

---

## Testing Strategy

Tests are integrated into each phase above (TDD). Summary:

| Phase | Test Type | What's Tested |
|-------|-----------|---------------|
| 1 | Unit + Template | URL passthrough, fallback URL, subject line format |
| 2 | Unit | Processor instantiation, scheduler cron pattern |
| 3 | Unit + Template | Unsubscribe URL, frequency options, author, overflow, org context |
| 4 | Template | Row/Column layout, severity dots, mobile tap targets, middle dot separator |
| 5 | Unit | Member filtering, preference handling, error isolation, deduplication |
| 6 | Template | Progressive urgency: healthy/warning/critical states, empty state with metrics |
| 7 | Unit + Template | Grouping logic, group rendering, per-group cap, fallback |

Run all tests: `pnpm --filter @tinyops/email test && pnpm --filter @tinyops/api typecheck`

Cross-client testing checklist (manual): verify rendered HTML in Litmus or Email on Acid for Outlook 2019 (Windows), Gmail (web + mobile), Apple Mail (macOS + iOS), and Outlook.com (web). Key areas: `border-radius` degrades gracefully in Outlook, `margin` on `Section` elements renders via React Email's table compilation, severity background colors work in both dark and light mode.

## Performance Considerations

- **Per-member delivery (Phase 5)** sends N emails instead of 1. Each email generates an unsubscribe token (DB query + possible insert). For small teams (target audience: 2-10 members), this is negligible. The digest runs in a BullMQ worker via the `@Processor` pattern so it won't block the API.
- **Grouped issue mapping (Phase 7)** adds a Map grouping pass over max 5 items. Negligible.
- **Deduplication check (Phase 5)** adds one lightweight query checking `lastAlertedAt` timestamps. Negligible.

## Migration Notes

- No database migrations required. All columns (`url`, `author`, `rule`, `lastAlertedAt`) already exist in the `findings` table.
- The standalone worker file `apps/api/src/workers/pr-health-digest.worker.ts` is deleted in Phase 2 and replaced with `@Processor`/`WorkerHost` classes inside the `pr-health` module.
- The `Issue` interface expansion (adding `severity`) is backward compatible since the field is optional.
- The `issueGroups` prop is optional, so existing email rendering continues to work during rollout.
- The shift from owner-only to per-member delivery (Phase 5) is the most significant behavioral change. All org members with `pr_health` email enabled and `emailFrequency: 'daily_digest'` will start receiving digests. Members without a preference record default to receiving the daily digest via code-level fallback (`pref?.emailFrequency ?? 'daily_digest'`), matching the application-level default in `constants.ts:12`. Note: the DB schema itself defaults `emailFrequency` to `'immediate'` (notification-preferences.ts:17), but the per-category override in `DEFAULT_PREFERENCES` sets `pr_health` to `'daily_digest'`.
- The `FrequencyOptions` type is exported from `layout.tsx` for the template to import.

## References

- Original issue: [GitHub #260](https://github.com/Okekejr/tinyops/issues/260)
- Bug location: `apps/api/src/modules/pr-health/pr-health-digest.service.ts:100`
- Standalone worker (to be deleted): `apps/api/src/workers/pr-health-digest.worker.ts`
- @Processor pattern reference: `apps/api/src/modules/pr-health/pr-health-recovery.processor.ts`
- Scheduler pattern reference: `apps/api/src/modules/pr-health/pr-health-recovery.scheduler.ts`
- Slack reference (correct URL usage): `apps/api/src/modules/pr-health/pr-health-slack.service.ts:36,76`
- Row/Column layout pattern: `packages/email/src/templates/daily-digest.tsx:92-124`
- Unsubscribe token generation: `apps/api/src/modules/notifications/notifications.service.ts:602-643`
- Frequency options pattern: `apps/api/src/modules/notifications/notifications.service.ts:198-209`
- Per-member digest pattern: `apps/api/src/modules/notifications/digest.processor.ts:122-126`
- Per-member error isolation pattern: `apps/api/src/modules/notifications/digest.processor.ts:130-137`
- Email color tokens: `packages/email/src/components/styles.ts:1-31`
- Layout unsubscribe/frequency handling: `packages/email/src/components/layout.tsx:80-125`
- Notification preferences schema: `packages/db/src/schema/notification-preferences.ts:5-32`
- PR Health constants: `packages/shared/src/constants/pr-health-pack.ts:1-7`
