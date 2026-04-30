## AI Context Summary

- **Purpose**: Complete email notification system for TinyOps — packages/email with React Email templates, Resend SDK, notification preferences, team routing, in-app notifications, and unsubscribe compliance
- **Use When**: Implementing any part of the email system, adding new templates, or modifying notification behavior
- **Key Components**: packages/email (new), packages/db/schema (new tables), apps/api/modules/notifications (new), apps/web settings/notifications tab, apps/web notification center
- **Critical Dependencies**: Resend SDK, @react-email/components, BullMQ (existing), Redis (existing), Drizzle ORM (existing)
- **Common Patterns**: React Email template components, BullMQ job queue, Drizzle schema + migration, NestJS module/controller/service, Next.js App Router pages
- **Related Files**: .context/business-review-email.md, .context/ux-review-email.md, .context/consumer-review-email.md

# Email Notification System Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for email rendering, notification service, preference API, and unsubscribe flow

## Overview

Build a complete email notification system for TinyOps that replaces all plain-text emails with branded HTML templates, adds notification preferences with CAN-SPAM compliant unsubscribe, implements team-based routing so the right people get the right emails, and adds an in-app notification center as the primary channel with email as secondary.

**Branch**: `feature/issue-4-resend-email-provider`
**Issue**: #4 — Set up Resend for email provider

## Current State Analysis

### What Exists Now
- **EmailProvider** (`apps/api/src/modules/integrations/providers/email.provider.ts`): Raw HTTP POST to `https://api.resend.com/emails`, sends `text` only (no `html`), uses `EMAIL_API_KEY` env var
- **team.service.ts** (line 24-38): Duplicate `sendEmail()` helper — separate raw `fetch()` to Resend, independent of EmailProvider
- **billing.service.ts** (line 381-386): Third email sending path using EmailProvider
- **payment-failure-email.worker.ts**: BullMQ worker for Day 3/7/12 dunning emails — hardcoded plain text content
- **pr-health-digest.worker.ts**: Daily 9 AM UTC cron — hardcoded plain text, broken preferences link at line 107
- **pr-health/notification-bell.tsx**: Client-side only notification bell for PR Health findings (localStorage-based, no backend)
- `EMAIL_API_KEY` not documented in `.env.example`
- From address: bare `noreply@tinyops.cc` (no display name)
- No HTML templates, no unsubscribe, no preferences table, no team routing

### Key Discoveries
- **Organizations table has `timezone` field** (schema line 18) — can use for digest scheduling
- **Existing notification bell** (`apps/web/src/components/pr-health/notification-bell.tsx`) — client-side only pattern we can extend to a global notification center
- **19 migrations exist** (0000-0018) — next migration will be 0019
- **Monorepo has `packages/db` and `packages/shared`** — new `packages/email` fits naturally
- **Settings page has 6 tabs** (profile, organization, team, billing, api, danger) — adding a "Notifications" tab
- **NestJS module pattern** with guards (JwtGuard, OrgGuard, RolesGuard) and audit interceptor
- **3 separate email sending implementations** need consolidation into `packages/email`

### Critical Architecture Note: Worker Process Boundary

**The existing workers (`worker-main.ts`, `payment-failure-email.worker.ts`, `pr-health-digest.worker.ts`) run as standalone Node.js processes OUTSIDE the NestJS DI container.** They use raw `bullmq`, `getDb()`, and direct class instantiation (`new EmailProvider()`). They cannot access NestJS-injected services.

**Resolution:** All new notification-sending workers will be implemented as `@nestjs/bullmq` processors (using the `@Processor` decorator) running inside the NestJS app process. The existing `@nestjs/bullmq` package (already a dependency at `^10.2.0` but currently unused) will be leveraged. The existing standalone workers (`payment-failure-email.worker.ts`, `pr-health-digest.worker.ts`) will be migrated to NestJS processors in Phase 6 as part of consolidation. This gives them full access to `NotificationsService`, `RecipientResolver`, and all injected dependencies.

The standalone `worker-main.ts` process continues to handle rule execution (its primary job) unchanged. Only email/notification workers move into the NestJS process.

## What We're NOT Doing

- **Weekly summary emails** — build the daily digest first, weekly is a future iteration
- **Onboarding drip sequence** (Day 3, Day 7 follow-ups) — welcome email only for now
- **A/B testing of email templates** — template registry supports it architecturally, but no testing infrastructure yet
- **Email analytics dashboard** — track basic Resend metrics via their dashboard, not custom UI
- **Desktop push notifications** — in-app notification center is the MVP
- **Resend inbound email forwarding** — not needed for TinyOps
- **Notification sound effects** — no audio in v1 (annoying in B2B). Tab title update (`[1] TinyOps`) is a v2 enhancement.
- **Notification grouping/stacking** — v1 shows individual items. Grouping (e.g., "5 rule failures from Rule X") is a v2 enhancement.
- **Email analytics dashboard** — track basic Resend metrics via their dashboard, not custom UI
- **Desktop push notifications** — in-app notification center is the MVP
- **Resend inbound email forwarding** — not needed for TinyOps

## Implementation Approach

**Architecture**: Follow the Clavo reference implementation pattern (packages/email with React Email + Resend SDK + template registry), adapted for TinyOps dark-first brand and NestJS API structure.

**Key Decisions**:
1. **Dark-first email design** — matches TinyOps product aesthetic, differentiates from generic SaaS
2. **Resend SDK** replaces raw HTTP calls — type safety, proper error handling
3. **Template registry** maps templateId → React component — enables queue-based sending
4. **Notification service** centralizes all email sending with routing logic — replaces 3 separate implementations
5. **In-app notifications table** is the canonical store — email is a delivery channel, not the source of truth
6. **Unsubscribe uses signed tokens** — no login required (CAN-SPAM compliance)
7. **Smart suppression** — dedup by (userId, category, resourceId) within a time window

---

## Phase 1: Email Package Foundation

### Overview
Create `packages/email` with design tokens, shared components, and the Resend SDK client. This is the foundation everything else builds on.

### Implementation

#### 1. Package scaffolding
**File**: `packages/email/package.json`

```json
{
  "name": "@tinyops/email",
  "version": "0.0.0",
  "private": true,
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "scripts": {
    "build": "tsc",
    "dev": "email dev -p 3002 --dir src/templates",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@react-email/components": "^0.0.36",
    "@react-email/render": "^2.0.4",
    "react": "^18.3.1",
    "resend": "^4.1.2"
  },
  "devDependencies": {
    "@react-email/preview-server": "5.2.10",
    "@types/node": "^22.0.0",
    "@types/react": "^18.3.18",
    "react-email": "^5.2.10",
    "typescript": "^5.7.3"
  }
}
```

**File**: `packages/email/tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "commonjs",
    "lib": ["ES2020"],
    "types": ["node"],
    "jsx": "react-jsx",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

#### 2. Design tokens
**File**: `packages/email/src/components/styles.ts`

TinyOps dark-first design system adapted for email (inline hex values, no CSS variables). Based on UX review specifications:

- **Colors**: Dark backgrounds (#0A0A0F page, #111115 surface, #1A1A1F raised), emerald accent (#10B981), status colors (success #6EE7B7, warning #F59E0B, danger #EF4444, info #60A5FA)
- **Typography**: Inter + Geist Mono font stacks, h1 22px/600, body 15px/400, label 11px/500 uppercase
- **Spacing**: containerPadding 32px, sectionGap 32px, cardPadding 24px

Full token definitions from UX review `.context/ux-review-email.md` section 2.

#### 3. Shared components
**Files**: `packages/email/src/components/`

| Component | File | Purpose |
|-----------|------|---------|
| Layout | `layout.tsx` | Header (TinyOps wordmark left-aligned) + footer (brand, preferences link, unsubscribe, legal). 520px max-width, dark page background. Accepts `preview` text and `unsubscribeUrl` prop. |
| CtaButton | `cta-button.tsx` | Primary (filled emerald #10B981) and secondary (ghost with border). Always includes fallback plain-text URL below. Min 48px height. |
| DataCard | `data-card.tsx` | Bordered card (#1A1A1F bg, #2D2D33 border, 8px radius) containing InfoRow items with dividers. |
| InfoRow | `info-row.tsx` | Label (11px uppercase tertiary) + value (15px primary) pair. Optional `large` prop for 28px metric display. |
| AlertBox | `alert-box.tsx` | Severity-colored left border (3px) with tinted background. Props: `severity: 'danger' | 'warning' | 'info'`, `title`, `children`. |
| StatusIndicator | `status-indicator.tsx` | 8px colored dot + uppercase label. Props: `status: 'success' | 'warning' | 'danger' | 'info' | 'neutral'`, `label`. |
| MetricRow | `metric-row.tsx` | HTML table layout for 2-3 metrics side by side. Each metric: large number + caption + optional color. |
| CodeBlock | `code-block.tsx` | Monospace display for rule names, deployment hashes, error messages. Geist Mono, emerald text on dark bg. |
| MetricDisplay | `metric-display.tsx` | Standalone single-metric display: large number (28px) + caption + optional delta with color (green for up, red for down). Used for individual KPIs like health score. |
| Divider | `divider.tsx` | Styled `<Hr>` with consistent color and spacing. |

Layout footer structure:
```
---  (divider)
TinyOps  (12px, muted, centered)
DevOps automation for engineering teams  (11px, tertiary)
[Manage preferences] · [Support] · [Docs]  (11px, accent links)
You're receiving this because you're {role} of {orgName}.
[Unsubscribe from {category}]  (clear, not hidden)
© 2026 TinyOps. All rights reserved.
```

#### 4. Resend client
**File**: `packages/email/src/client.ts`

```typescript
// Pattern from Clavo, adapted for TinyOps
// - sendEmail(options): Renders React component to HTML, sends via Resend SDK
// - sendTemplateEmail(options): Looks up template by ID, creates element, calls sendEmail
// - EMAIL_ENABLED env var toggle (default: true in production)
// - From: "TinyOps <noreply@tinyops.cc>" (display name included)
// - Uses RESEND_API_KEY (renamed from EMAIL_API_KEY)
```

Key differences from Clavo:
- Single from address (no invoice variant)
- No reply-to (noreply pattern)
- TypeScript strict mode
- Env var: `RESEND_API_KEY` (not `EMAIL_API_KEY`)
- `EMAIL_ENABLED` gates email sending only — in-app notifications are always created regardless of this flag
- Adds RFC 8058 `List-Unsubscribe` and `List-Unsubscribe-Post` headers to every non-transactional email. These enable Gmail/Outlook's native inbox "Unsubscribe" button. Passed via Resend SDK's `headers` param.
- Adds `idempotencyKey` (Resend supports this) using `notificationId` to prevent duplicate sends on retry

**Light-mode email fallback strategy:**
Although TinyOps is dark-first, Gmail mobile can force color inversion. The Layout component must include:
- `<meta name="color-scheme" content="dark">` and `<meta name="supported-color-schemes" content="dark">`
- `@media (prefers-color-scheme: light)` overrides in a `<style>` block: swap page bg to `#F8FAFC`, text to `#1A1A1F`, surface to `#FFFFFF`
- Test in Litmus or Email on Acid for Gmail, Outlook, and Apple Mail rendering in both modes

**Outlook compatibility:**
- Use `<!--[if mso]>` conditional comments for table-based fallback layouts
- CTA buttons use VML fallback for rounded corners in Outlook desktop
- Container wraps in a `<table>` with explicit width (Outlook ignores `max-width`)

#### 5. Template registry and exports
**File**: `packages/email/src/index.ts`

Barrel exports for all components, templates, types, and the template registry. Registry maps string IDs to `{ component, from }` objects. Start with empty registry — templates added in Phase 3.

**Template ID type safety:** The registry uses `as const` assertion so `TemplateId = keyof typeof templates` is a compile-time union type (e.g., `'welcome' | 'team-invitation' | 'approval-request' | ...`). The `sendTemplateEmail()` function accepts `templateId: TemplateId` (not `string`), giving compile-time validation that the template exists. Services call `notify()` with `emailTemplateId: TemplateId` — a typo like `'aproval-request'` fails at compile time, not runtime.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **styles.ts**: Verify all color values are valid hex, all font sizes are strings with 'px', no undefined tokens
- **client.ts**: Mock Resend SDK — verify `sendEmail` renders React to HTML and calls `resend.emails.send` with correct params. Verify `EMAIL_ENABLED=false` returns `{ skipped: true }`. Verify missing `RESEND_API_KEY` throws.
- **Layout component**: Render to HTML string, verify it contains: `lang="en"`, preview text in hidden span, TinyOps wordmark, footer with unsubscribe link, `role="presentation"` on layout tables
- **Each shared component**: Render to HTML string, verify expected markup and inline styles

#### Integration Tests
- **Template rendering**: Render each template with PreviewProps, verify output is valid HTML under 100KB, contains no broken style references

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email build` succeeds
- [ ] `pnpm --filter @tinyops/email typecheck` passes
- [ ] All unit tests pass
- [ ] Template rendering tests produce valid HTML

#### Manual Verification
- [ ] `pnpm --filter @tinyops/email dev` launches React Email preview at localhost:3002
- [ ] Components render correctly in preview
- [ ] Dark theme looks correct in preview

---

## Phase 2: Database Schema — Notifications, Preferences, Unsubscribe

### Overview
Add three new tables: `notifications` (in-app notification store), `notification_preferences` (per-user per-category settings), and `unsubscribe_tokens` (for one-click email unsubscribe without login).

### Implementation

#### 1. Notification preferences schema
**File**: `packages/db/src/schema/notification-preferences.ts`

```typescript
// Table: notification_preferences
// Columns:
//   id: uuid PK
//   userId: uuid FK → users.id (cascade delete)
//   orgId: uuid FK → organizations.id (cascade delete)
//   category: varchar(50) — 'security' | 'billing' | 'approvals' | 'pr_health' | 'rule_alerts' | 'cost_guard' | 'deploy_safety' | 'integration_issues' | 'policy_violations' | 'team_updates'
//   emailEnabled: boolean (default true)
//   emailFrequency: varchar(20) — 'immediate' | 'daily_digest' | 'weekly_digest'
//   inAppEnabled: boolean (default true)
//   updatedAt: timestamp
// Unique index: (userId, orgId, category)
```

Additional columns for quiet hours enforcement:
```typescript
//   quietHoursEnabled: boolean (default false)
//   quietHoursStart: varchar(5) — 'HH:MM' format, e.g. '22:00'
//   quietHoursEnd: varchar(5) — 'HH:MM' format, e.g. '08:00'
//   quietHoursTimezone: varchar(64) — IANA timezone, e.g. 'America/Los_Angeles'
```

These are stored in the `notification_preferences` table with a special `category: '_quiet_hours'` row. The `emailEnabled` and `emailFrequency` columns are unused for this row — only the quiet hours columns matter. This avoids creating a separate table. The notification service checks these before sending any non-mandatory immediate email.

Default preferences are NOT stored — absence means "use defaults." Only store overrides.

Default rules (enforced in code, not DB):
- `security`, `billing`: emailEnabled=true, emailFrequency='immediate' — **cannot be disabled**
- `approvals`: emailEnabled=true, emailFrequency='immediate'
- `pr_health`: emailEnabled=true, emailFrequency='daily_digest'
- `rule_alerts`: emailEnabled=true, emailFrequency='daily_digest'
- `cost_guard`: emailEnabled=true, emailFrequency='immediate'
- `deploy_safety`: emailEnabled=true, emailFrequency='immediate'
- `integration_issues`: emailEnabled=true, emailFrequency='daily_digest'
- `policy_violations`: emailEnabled=true, emailFrequency='daily_digest'
- `team_updates`: emailEnabled=true, emailFrequency='immediate'

#### 2. Notifications schema (in-app notification center)
**File**: `packages/db/src/schema/notifications.ts`

```typescript
// Table: notifications
// Columns:
//   id: uuid PK
//   userId: uuid FK → users.id (cascade delete) — the recipient
//   orgId: uuid FK → organizations.id (cascade delete)
//   category: varchar(50) — same enum as preferences
//   title: varchar(255)
//   body: text
//   actionUrl: text — deep link into the app
//   resourceType: varchar(50) — 'approval' | 'rule' | 'integration' | 'billing' | 'pr' | 'policy' | 'team' | 'deploy' | 'cost'
//   resourceId: varchar(255) — ID of the related resource
//   severity: varchar(20) — 'info' | 'warning' | 'danger' | 'success'
//   readAt: timestamp (nullable — null = unread)
//   emailSentAt: timestamp (nullable — null = not sent via email)
//   emailMessageId: varchar(255) (nullable — Resend message ID for tracking)
//   createdAt: timestamp
// Indexes: (userId, orgId, readAt), (userId, orgId, category), (userId, createdAt DESC)
```

#### 3. Unsubscribe tokens schema
**File**: `packages/db/src/schema/unsubscribe-tokens.ts`

```typescript
// Table: unsubscribe_tokens
// Columns:
//   id: uuid PK
//   userId: uuid FK → users.id (cascade delete)
//   orgId: uuid FK → organizations.id (cascade delete)
//   token: varchar(64) unique — crypto random hex
//   createdAt: timestamp
// Indexes: (token) unique, (userId, orgId) unique
// One token per user-org pair, reused across emails. Created on first email send.
// The (userId, orgId) unique constraint prevents race conditions creating duplicate tokens.
```

The token encodes the user+org. When clicked, the unsubscribe page shows their preferences and lets them toggle categories off without logging in.

#### 4. Add bounce tracking to users table
**File**: `packages/db/src/schema/users.ts`

Add two columns:
```typescript
//   emailBouncedAt: timestamp (nullable) — set when Resend webhook reports a hard bounce
//   emailSuppressionReason: varchar(50) (nullable) — 'bounced' | 'complained' | null
```

The notification service checks these before sending: if `emailBouncedAt` is set, skip email delivery for that user (prevent re-sending to known-bad addresses, protecting domain reputation). The Resend webhook handler (Phase 10) sets these on `email.bounced` and `email.complained` events.

#### 5. Export from schema index
**File**: Update `packages/db/src/schema/index.ts` to export all three new tables.

#### 5. Generate migration
Run `pnpm --filter @tinyops/db db:generate` to create migration SQL file (will be 0019).

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Schema types**: Verify TypeScript types compile correctly for all new tables
- **Default preferences logic**: Test the `getEffectivePreference(userId, orgId, category)` helper returns correct defaults when no override exists, and respects overrides when they do

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/db build` succeeds
- [ ] Migration SQL file generated at `packages/db/src/migrations/0019_*.sql`
- [ ] Schema types are correct (typecheck passes)

#### Manual Verification
- [ ] Migration applies cleanly to local database
- [ ] Tables created with correct columns and indexes
- [ ] Unique constraints work (duplicate insert rejected)

---

## Phase 3: P0 Email Templates (5 Templates)

### Overview
Build the 5 highest-priority templates identified by the business review. Each template follows the dark-first design system with PreviewProps for development preview.

### Implementation

#### 1. Welcome/Onboarding
**File**: `packages/email/src/templates/welcome.tsx`

**Subject**: "Welcome to TinyOps"
**Preview**: "Your DevOps automation platform is ready."

Structure (from UX review blueprint):
- h1: "Welcome to TinyOps" (left-aligned)
- Greeting: "Hey {firstName},"
- Brief value prop (2 sentences max)
- DataCard: workspace name, plan, member count
- Numbered steps: 1. Connect GitHub 2. Configure first rule 3. Invite team
- Primary CTA: "Open your dashboard" → `{appUrl}/dashboard`
- Fallback URL below CTA
- Caption: "Questions? Reply to this email or check our docs."
- Footer note: "You can customize your notification preferences anytime in Settings." (trust signal — we won't spam you)

**Props**: `firstName`, `workspaceName`, `planName`, `memberCount`, `appUrl`, `unsubscribeUrl`

#### 2. Team Invitation
**File**: `packages/email/src/templates/team-invitation.tsx`

**Subject**: "{inviterName} invited you to {orgName} on TinyOps"
**Preview**: "Join {orgName} as {role} on TinyOps"

Structure:
- h1: "You've been invited"
- Body: "{inviterName} invited you to join {orgName} as {role}."
- DataCard: organization name, your role, expires in {days} days
- Primary CTA: "Accept invitation" → `{appUrl}/invite/{token}`
- Caption: "This invitation expires on {expiresAt}."

**Props**: `inviterName`, `orgName`, `role`, `token`, `expiresAt`, `appUrl`, `unsubscribeUrl`

#### 3. Approval Request
**File**: `packages/email/src/templates/approval-request.tsx`

**Subject**: "{requesterName} requested approval: {ruleName}"
**Preview**: "Action required. Deployment approval for {repoName}"

Structure:
- StatusIndicator: "PENDING APPROVAL" (amber)
- h1: "Approval requested"
- Body: "{requesterName} is requesting your approval."
- DataCard: rule name, repository, triggered by, requested at
- AlertBox (info): requester's notes (if provided)
- Primary CTA: "Review and respond" → `{appUrl}/approvals/{approvalId}`
- Caption: "This request expires in {expiryHours} hours."

**Props**: `requesterName`, `ruleName`, `repoName`, `triggerEvent`, `requestedAt`, `notes`, `expiryHours`, `approvalId`, `appUrl`, `unsubscribeUrl`

#### 4. Payment Failed (3 tiers)
**File**: `packages/email/src/templates/payment-failed.tsx`

Single component with `severity: 'first' | 'retry' | 'final'` prop. Uses UX review blueprint:

- **Tier 1 (first)**: No status indicator. h1: "Payment didn't go through". Reassuring tone. DataCard: plan, amount, next retry date, attempt 1 of 4. CTA: "Update payment method". Caption: "Your access is unaffected."
- **Tier 2 (retry)**: StatusIndicator "PAYMENT OVERDUE" (amber). AlertBox (warning): "Attempt {n} of 4 failed. Access restricted after final attempt." CTA: "Update payment method".
- **Tier 3 (final)**: StatusIndicator "ACCESS AT RISK" (red). AlertBox (danger): "All rules, monitoring, and deployments will be paused." DataCard adds: team affected count, rules paused count. CTA: "Update payment method now". Secondary link: "Contact support".

**Props**: `severity`, `firstName`, `planName`, `amount`, `retryDate`, `finalDate`, `attemptNumber`, `memberCount`, `ruleCount`, `appUrl`, `unsubscribeUrl`

#### 5. Plan Change Confirmation
**File**: `packages/email/src/templates/plan-change.tsx`

**Subject (upgrade)**: "Your TinyOps plan has been upgraded to {newPlan}"
**Subject (downgrade)**: "Your TinyOps plan has been changed to {newPlan}"
**Preview**: "{oldPlan} → {newPlan}. Here's what changed."

Structure:
- StatusIndicator: "PLAN UPGRADED" (success) or "PLAN CHANGED" (neutral)
- h1: "Plan {upgraded/changed}"
- DataCard: previous plan, new plan, effective date, new billing amount
- If downgrade: AlertBox (warning) listing features lost and new limits
- If upgrade: List of features gained
- Primary CTA: "View your plan details" → `{appUrl}/settings?tab=billing`

**Props**: `direction: 'upgrade' | 'downgrade'`, `firstName`, `oldPlan`, `newPlan`, `effectiveDate`, `newAmount`, `featuresChanged`, `appUrl`, `unsubscribeUrl`

#### 6. Register all templates in registry
**File**: Update `packages/email/src/index.ts` — add all 5 templates to the `templates` const and export types.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Each template**: Render with PreviewProps, verify:
  - Output is valid HTML
  - Contains expected subject-related content
  - Contains CTA link with correct URL pattern
  - Contains unsubscribe link
  - Contains fallback plain-text URL
  - Output is under 100KB
  - Contains `lang="en"` on html tag
  - Contains preview text in hidden span
- **Payment failed**: Render all 3 severity tiers, verify visual escalation (no status indicator on first, amber on retry, red on final)

#### Integration Tests
- **Cross-template consistency**: All templates render with same Layout wrapper, same footer structure, same font stack

### Success Criteria

#### Automated Verification
- [ ] All template tests pass
- [ ] `pnpm --filter @tinyops/email build` succeeds
- [ ] TypeScript compilation with no errors

#### Manual Verification
- [ ] Each template renders correctly in React Email preview (localhost:3002)
- [ ] Dark background renders correctly
- [ ] CTA buttons are clickable with correct hover states
- [ ] Preview text shows correctly
- [ ] Mobile view (narrow preview) looks correct

---

## Phase 4: Notification Service & Email Queue

### Overview
Build the central `NotificationsModule` in the API that replaces all existing email sending code. This service handles: creating in-app notifications, checking preferences, routing to correct recipients, queuing emails, and smart suppression.

### Implementation

#### 1. Notification service
**File**: `apps/api/src/modules/notifications/notifications.service.ts`

Core methods:
```typescript
class NotificationsService {
  // Main entry point — all notifications flow through here
  async notify(params: {
    orgId: string;
    category: NotificationCategory;
    title: string;
    body: string;
    actionUrl: string;
    resourceType: string;
    resourceId: string;
    severity: 'info' | 'warning' | 'danger' | 'success';
    recipients: NotificationRecipient[]; // { userId, email, role }
    emailTemplateId?: string;
    emailData?: Record<string, unknown>;
    emailSubject?: string;
    suppressionKey?: string; // For dedup: e.g., "rule-failure:{ruleId}"
    suppressionWindowMs?: number; // Default 1 hour
  }): Promise<void>;

  // For each recipient:
  // 1. Check user's emailBouncedAt — if set, skip email (still create in-app notification)
  // 2. Check notification_preferences (respect emailEnabled, emailFrequency)
  // 3. Check smart suppression (atomic SET NX — skip if same suppressionKey sent within window)
  // 4. Insert into notifications table (in-app — always, unless inAppEnabled=false)
  // 5. If emailEnabled and emailFrequency='immediate':
  //    a. Check quiet hours: if current time is within user's quiet hours AND category is not security/billing, hold and schedule delivery at quiet hours end time
  //    b. Otherwise: queue email job immediately
  // 6. If emailFrequency='daily_digest': mark for digest aggregation (digest processor handles)
  //
  // Consistency: The DB insert (step 4) and queue operation (step 5) are NOT in a transaction.
  // If queue fails after DB insert: in-app notification exists but email not sent. Acceptable —
  // the in-app notification is the primary channel. If DB fails before queue: nothing sent. Also acceptable.
  // We explicitly accept eventual consistency here rather than adding outbox pattern complexity.
  //
  // For invitation emails (userId=null): skip in-app notification insert entirely (no user to notify).
  // Queue email directly. The Layout component receives unsubscribeUrl=null for invitations — the
  // footer shows "Manage preferences after joining" instead of an unsubscribe link.
  // Idempotency key for invitations: use `invitation:{invitationId}` instead of notificationId.

  // Preference helpers
  async getEffectivePreferences(userId: string, orgId: string, category: string): Promise<EffectivePreference>;
  async updatePreference(userId: string, orgId: string, category: string, updates: Partial<PreferenceUpdate>): Promise<void>;
  async getAllPreferences(userId: string, orgId: string): Promise<PreferenceSummary[]>;

  // In-app notification queries
  async getNotifications(userId: string, orgId: string, filters?: { unreadOnly?: boolean; category?: string; limit?: number; offset?: number }): Promise<PaginatedNotifications>;
  async markRead(userId: string, notificationIds: string[]): Promise<void>;
  async markAllRead(userId: string, orgId: string): Promise<void>;
  async getUnreadCount(userId: string, orgId: string): Promise<number>;
}
```

#### 2. Recipient resolver
**File**: `apps/api/src/modules/notifications/recipient-resolver.ts`

Encapsulates the routing logic from the consumer review:

```typescript
// Given an orgId and notification category, resolve who should receive it
async function resolveRecipients(orgId: string, category: string, context?: {
  ruleCreatorId?: string;
  approverId?: string;
  requesterId?: string;
  deployerId?: string;
  integratorId?: string; // who connected the integration
}): Promise<NotificationRecipient[]>;

// Routing rules (from consumer review):
// billing, security → owner + billing contacts (admins)
// approvals.request → all eligible approvers (admins + owner)
// approvals.response → the original requester
// pr_health → owner + opted-in members
// rule_alerts → rule creator + org admins
// cost_guard → owner + admins
// deploy_safety → deployer + admins
// integration_issues → integrator + admins
// policy_violations → policy admins + owner
// team_updates → affected user + admins
```

#### 3. Smart suppression
**File**: `apps/api/src/modules/notifications/suppression.service.ts`

Uses Redis for atomic dedup:
```typescript
// Atomic check-and-set using SET NX EX (prevents TOCTOU race conditions):
// redis.set(`suppress:${orgId}:${category}:${suppressionKey}`, '1', 'EX', windowSeconds, 'NX')
// Returns 'OK' if key was set (first notification — send it)
// Returns null if key already exists (duplicate — skip it)
// Never use separate GET + SET — concurrent notifications would both pass the check.
```

**Redis unavailability fallback:** If Redis is null or unreachable, suppression is skipped (allow-all) and a warning is logged. Over-notifying is preferable to silently dropping notifications. The service catches Redis errors gracefully.

Prevents: rule failing every 5 minutes generating 288 emails/day. Instead: one alert on first failure, then silence until window expires or state changes.

#### 4. Email queue integration
**File**: `apps/api/src/modules/notifications/email-queue.service.ts`

Wraps BullMQ queue operations:
```typescript
class EmailQueueService {
  async queueEmail(params: {
    to: string;
    subject: string;
    templateId: TemplateId; // Compile-time validated template ID
    data: Record<string, unknown>;
    notificationId: string; // Links back to notifications table
    // Note: appUrl is NOT in job data. The NestJS processor reads process.env.FRONTEND_URL
    // directly since it runs inside the NestJS process (not a standalone worker).
  }): Promise<void>;
  // Job options: { attempts: 3, backoff: { type: 'exponential', delay: 2000 } }
  // This means: retry up to 3 times with 2s, 4s, 8s backoff
  // Retryable: 429 (rate limit), 5xx (server error), network errors
  // Permanent failure: 4xx (bad request, invalid recipient) — do not retry

  async queueDigestEmail(params: {
    userId: string;
    orgId: string;
    scheduledFor: Date; // Timezone-aware
  }): Promise<void>;
}
```

#### 5. Email processor (NestJS BullMQ processor)
**File**: `apps/api/src/modules/notifications/email.processor.ts`

A `@Processor('email-delivery')` class inside the NestJS app (not a standalone worker). This gives it full access to injected services.

```typescript
@Processor('email-delivery')
export class EmailProcessor extends WorkerHost {
  // Injected: getDb(), Logger
  // Job data: { to, subject, templateId, data, notificationId, appUrl }
  // 1. Check user's emailBouncedAt — if set, skip (don't send to bounced addresses)
  // 2. Call sendTemplateEmail() from @tinyops/email
  // 3. On success: update notifications.emailSentAt and emailMessageId
  // 4. On failure: check error type
  //    - 429 / 5xx / network: throw (BullMQ will retry with exponential backoff)
  //    - 4xx (invalid recipient): log, mark notification as email_failed, do NOT retry
}
```

**Rate limiting:** Add a simple token-bucket rate limiter in the processor:
- Resend Pro allows 10 emails/sec. Set processor concurrency to 3.
- Before each send, check a Redis counter (`email:rate:{second}`) with 1-second TTL.
- If counter >= 8 (leaving headroom), delay the job by 1 second using `job.moveToDelayed()`.
- This prevents 429 errors when many emails are queued simultaneously (e.g., team-wide notification).

**Dead letter handling:** Configure BullMQ with `removeOnFail: { count: 1000 }` to retain failed jobs for inspection. Add a log alert when the failed job count exceeds 10 in an hour (simple threshold check in the processor's `onFailed` handler).

#### 6. Digest processor (NestJS BullMQ processor, replaces pr-health-digest.worker.ts)
**File**: `apps/api/src/modules/notifications/digest.processor.ts`

A `@Processor('digest')` class inside NestJS. Runs via a repeatable job scheduled every hour.

For each user with pending digest notifications:
1. Check user's timezone preference (from org.timezone)
2. Check if digest has NOT already been sent today for this user-org (prevents duplicate digests from clock skew). Use a `>= preferred hour AND not-yet-sent-today` range check — never exact hour match.
3. Aggregate all unsent-via-email notifications with `emailFrequency='daily_digest'` since last digest
4. If zero items: skip silently (do NOT send an empty digest)
5. Render a combined digest email with sections per category
6. Queue the combined email via EmailQueueService

**Catch-up behavior:** If the processor was down for 24 hours, it will see a large backlog. Cap to the most recent 20 items per category in the digest. Include a "and N more — view all in dashboard" link.

**Transition from old PR Health cron:** Phase 6 will remove the `createPrHealthDigestWorker()` call from `worker-main.ts` and delete the repeatable job from the BullMQ queue. The new digest processor replaces it entirely. Deployment order: deploy new digest processor first (it handles "not yet sent today" check), then remove old cron in the same release.

#### 7. Combined digest template
**File**: `packages/email/src/templates/daily-digest.tsx`

One email with sections:
- PR Health section (if findings exist)
- Rule Alerts section (if failures exist)
- Policy Violations section (if any)
- Integration Issues section (if any)
- Each section is collapsible-style (header + items)
- "View all in dashboard" CTA at bottom

**Props**: `firstName`, `date`, `sections: DigestSection[]`, `appUrl`, `unsubscribeUrl`

#### 8. NestJS module registration
**Files**:
- `apps/api/src/modules/notifications/notifications.module.ts`
- `apps/api/src/modules/notifications/notifications.controller.ts` (REST endpoints for preferences + notification list)
- Update `apps/api/src/app.module.ts` to import NotificationsModule

#### 9. Notification controller endpoints
**File**: `apps/api/src/modules/notifications/notifications.controller.ts`

```
GET  /api/notifications                    → getNotifications(query: { unreadOnly, category, limit, offset })
POST /api/notifications/mark-read          → markRead(body: { ids: string[] })
POST /api/notifications/mark-all-read      → markAllRead()
GET  /api/notifications/unread-count       → getUnreadCount()

GET  /api/notifications/preferences        → getAllPreferences()
PATCH /api/notifications/preferences/:category → updatePreference(body: { emailEnabled, emailFrequency })
```

All endpoints use `@UseGuards(JwtGuard, OrgGuard)` — user must be authenticated.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **NotificationsService.notify()**: Mock DB + Redis + queue. Verify: notification inserted, preferences checked, email queued when enabled, suppression works (second call within window skips)
- **RecipientResolver**: Test each category routes to correct roles. Test approval.request goes to approvers. Test billing goes to owner.
- **SuppressionService**: Test key creation, TTL, dedup within window, allows after window expires
- **EmailQueueService**: Verify correct job data structure passed to BullMQ
- **getEffectivePreferences**: Returns defaults when no override exists. Returns override when it does. Respects mandatory categories (security, billing always enabled).

#### Integration Tests
- **Full notify flow**: Create a notification, verify DB record, verify queue job, verify suppression
- **Preference updates**: Set preference, verify notification respects it
- **Digest aggregation**: Create multiple notifications with daily_digest frequency, verify they aggregate

### Success Criteria

#### Automated Verification
- [ ] All unit and integration tests pass
- [ ] TypeScript compilation passes
- [ ] API starts without errors with new module

#### Manual Verification
- [ ] Create a test notification via service, verify it appears in DB
- [ ] Queue an email, verify it processes (check Resend dashboard)
- [ ] Suppression: trigger same notification twice within 1 hour, verify only one email sent

---

## Phase 5: Unsubscribe & Preference Management (CAN-SPAM Compliance)

### Overview
Build the unsubscribe flow (no-login-required, one-click from email) and the in-app notification preferences page in Settings.

### Implementation

#### 1. Unsubscribe endpoint (public, no auth)
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`

```
GET  /api/unsubscribe/:token                → showPreferencePage (returns current preferences)
POST /api/unsubscribe/:token/category/:cat  → unsubscribeFromCategory
POST /api/unsubscribe/:token/all            → unsubscribeFromAll (except security + billing)
```

No authentication required. Token lookup in `unsubscribe_tokens` table resolves userId + orgId. Returns JSON for API or redirects to frontend page.

#### 2. Unsubscribe frontend page
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`

Public page (not behind auth). Server-rendered for maximum compatibility (works without JS).

**Happy path:**
- TinyOps dark branding (matches product aesthetic)
- "Manage your email preferences"
- Current category preferences with toggle switches (bidirectional — can toggle off AND back on)
- Locked categories (security, billing) show: "Always on — these protect your account" with explanatory text
- "Unsubscribe from all" button (except mandatory) — toggles are bidirectional, not one-way
- Auto-saves each toggle change immediately with inline checkmark confirmation (no "Save" button needed)
- Optional: "I'd prefer weekly instead of daily" quick-switch per category
- No login required, no "are you sure" confirmation

**Error/edge case states:**
- **Invalid/expired token:** Branded error page (NOT a raw 404). Shows TinyOps logo, "This link has expired or is invalid", and guidance: "Log in to manage your preferences in Settings, or contact support@tinyops.cc." This is a public-facing page — it must feel intentional, not broken.
- **Loading:** Skeleton matching the preference layout (category rows with shimmer placeholders)
- **Save failure:** Red inline error below the affected toggle: "Couldn't update. Try again." with retry action.

**Mobile-first:** This page is primarily accessed from email on phones. Design mobile-first:
- Stacked card layout (one card per category) instead of table columns
- Touch-friendly toggle switches (48px tap target)
- Full-width on mobile, max 480px centered on desktop

**Rate limiting:** The unsubscribe endpoints are public. Apply a dedicated rate limit of 30 requests/minute per IP on these routes (in addition to the global limit). Tokens are 256-bit so brute-force is infeasible, but rate limiting is defense-in-depth.

#### 3. Token generation
**File**: Update `apps/api/src/modules/notifications/notifications.service.ts`

When sending any email, generate an unsubscribe token if one doesn't exist for (userId, orgId):
```typescript
async getOrCreateUnsubscribeToken(userId: string, orgId: string): Promise<string> {
  // Check existing token
  // If exists, return it
  // If not, generate crypto.randomBytes(32).toString('hex'), insert, return
}
```

Token is included in every email via the Layout component's `unsubscribeUrl` prop:
`{FRONTEND_URL}/unsubscribe/{token}`

#### 4. Notification preferences tab in Settings
**File**: Update `apps/web/src/app/(dashboard)/settings/page.tsx`

Add a 7th tab: `{ id: 'notifications', label: 'Notifications', icon: Bell }`

Tab content:
```
Notification Preferences
========================

Category              | Email          | In-App
---------------------------------------------------
Security alerts       | Always on      | Always on     (locked)
Payment issues        | Always on      | Always on     (locked)
Approval requests     | [Immediate ▾]  | Always on
PR Health digest      | [Daily ▾]      | Always on
Rule failure alerts   | [Daily ▾]      | Always on
Cost Guard alerts     | [Immediate ▾]  | Always on
Deploy Safety         | [Immediate ▾]  | Always on
Integration issues    | [Daily ▾]      | Always on
Policy violations     | [Daily ▾]      | Always on
Team updates          | [Immediate ▾]  | Always on

Quiet hours: [ ] Enable quiet hours
  Start: [10:00 PM]  End: [8:00 AM]
  Timezone: [America/Los_Angeles] (auto-detected)
```

(No "Save changes" button — auto-save on each change.)

Frequency dropdown options: Immediate, Daily digest, Off
"Off" disables email but in-app stays on.
Security and Billing rows are locked (no dropdown, shows "Always on").

**Interaction model:** Auto-save each change immediately (like GitHub notification settings). Each toggle/dropdown change triggers an API call. Show inline checkmark on success, inline error on failure. No "Save changes" button — reduces friction and prevents unsaved-changes confusion.

**Frontend states:**
- **Loading:** Skeleton rows matching the category table layout
- **Error (API unreachable):** "Couldn't load your preferences. [Retry]" centered in the tab
- **Save error:** Red text below the affected row: "Couldn't update. [Try again]"
- **Success:** Brief green checkmark animation next to the changed control (fades after 1.5s)

**Responsive behavior:** On mobile (< 640px), collapse the table into stacked cards (one per category). Each card shows: category name, current email setting as a dropdown, in-app status. Quiet hours section remains full-width.

**Quiet hours UI detail:**
- Toggle: "Enable quiet hours"
- Time pickers: Start and End (HH:MM format, 30-minute increments)
- Timezone: Auto-detected from browser (`Intl.DateTimeFormat().resolvedOptions().timeZone`), with manual override dropdown
- Validation: If start == end, show error "Start and end times must be different"

**"Send test notification" button:** At the bottom of the preferences tab. Sends a test email to the user's address AND creates a test in-app notification. Confirms the system works. Label: "Send a test notification to {email}".
- **Loading state:** Button shows spinner, disabled to prevent double-click
- **Success:** Green checkmark + "Sent — check your inbox." (fades after 3s)
- **Error:** Red text below: "Test email couldn't be sent. Check your Resend configuration." with specific error if available (e.g., "Resend API key missing")
- Debounce: 10-second cooldown between test sends to prevent abuse

#### 5. API client additions
**File**: Update `apps/web/src/lib/api-client.ts`

Add methods:
```typescript
getNotificationPreferences(): Promise<PreferenceSummary[]>
updateNotificationPreference(category: string, updates: { emailEnabled?: boolean; emailFrequency?: string }): Promise<void>
getNotifications(params: { unreadOnly?: boolean; category?: string; limit?: number; offset?: number }): Promise<PaginatedNotifications>
markNotificationsRead(ids: string[]): Promise<void>
markAllNotificationsRead(): Promise<void>
getUnreadNotificationCount(): Promise<{ count: number }>
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Token generation**: Verify token is 64-char hex, verify reuse for same userId+orgId
- **Unsubscribe endpoint**: Valid token returns preferences. Invalid token returns 404. Category unsubscribe updates DB.
- **Preference tab rendering**: Component renders all categories with correct defaults

#### Integration Tests
- **Full unsubscribe flow**: Generate token → call unsubscribe endpoint → verify preference updated → verify next notification skips email for that category
- **"Unsubscribe from all"**: Verify all non-mandatory categories disabled

### Success Criteria

#### Automated Verification
- [ ] Unsubscribe endpoint returns correct data for valid token
- [ ] Invalid token returns 404
- [ ] Preference updates persist correctly
- [ ] All tests pass

#### Manual Verification
- [ ] Click unsubscribe link in email → lands on preference page without login
- [ ] Toggle a category off → save → verify no more emails for that category
- [ ] Settings > Notifications tab shows correct current preferences
- [ ] "Always on" categories cannot be toggled off

---

## Phase 6: Consolidate Existing Email Code & Connect Services

### Overview
Replace all 3 existing email sending implementations with the new notification service. Update every service that sends emails to go through `NotificationsService.notify()`.

### Implementation

#### 1. Update environment variables
**Files**: `apps/api/.env.example`, Railway API service env vars

Rename `EMAIL_API_KEY` → `RESEND_API_KEY`. Add:
```
RESEND_API_KEY=re_...
EMAIL_ENABLED=true
EMAIL_FROM=TinyOps <noreply@tinyops.cc>
```

Update all references in code:
- `email.provider.ts` line 26: `process.env.EMAIL_API_KEY` → `process.env.RESEND_API_KEY`
- `team.service.ts` line 25: `process.env.EMAIL_API_KEY` → `process.env.RESEND_API_KEY`
- `billing.service.ts`: Uses EmailProvider, which reads the env var

**Backward compatibility**: During transition, check both `RESEND_API_KEY` and `EMAIL_API_KEY` (prefer new name). Remove fallback after Railway env is updated.

#### 2. Replace team.service.ts email sending
**File**: `apps/api/src/modules/team/team.service.ts`

Remove the standalone `sendEmail()` function (lines 24-38). Replace all email sends with:
```typescript
// In sendInvitation():
this.notificationsService.notify({
  orgId,
  category: 'team_updates',
  title: `${inviterName} invited you to ${orgName}`,
  body: `You've been invited as ${role}`,
  actionUrl: `${FRONTEND_URL}/invite/${token}`,
  resourceType: 'team',
  resourceId: invitationId,
  severity: 'info',
  recipients: [{ userId: null, email: inviteeEmail, role: 'invitee' }],
  emailTemplateId: 'team-invitation',
  emailSubject: `${inviterName} invited you to ${orgName} on TinyOps`,
  emailData: { inviterName, orgName, role, token, expiresAt, appUrl: FRONTEND_URL },
});
```

Note: For invitations, `userId` may be null (invitee not yet a user). The notification service handles this by sending email directly without creating an in-app notification.

#### 3. Replace billing.service.ts email sending
**File**: `apps/api/src/modules/billing/billing.service.ts`

Replace `sendPaymentFailureEmail()` (lines 388-423) and `sendDowngradeEmail()` (lines 425-458):
```typescript
// On payment failure:
this.notificationsService.notify({
  orgId,
  category: 'billing',
  title: 'Payment didn\'t go through',
  body: `Your ${planName} payment couldn't be processed.`,
  actionUrl: `${FRONTEND_URL}/settings?tab=billing`,
  resourceType: 'billing',
  resourceId: orgId,
  severity: 'warning',
  recipients: await this.recipientResolver.resolve(orgId, 'billing'),
  emailTemplateId: 'payment-failed',
  emailSubject: 'Payment issue — we\'ll retry automatically',
  emailData: { severity: 'first', firstName: ownerName, planName, amount, ... },
});
```

#### 4. Migrate payment-failure-email worker to NestJS processor
**File**: Create `apps/api/src/modules/notifications/payment-failure.processor.ts`

Migrate from the standalone `apps/api/src/workers/payment-failure-email.worker.ts` to a `@Processor('payment-failure-emails')` class inside NestJS. This processor:
- Receives delayed jobs (Day 3/7/12) from billing.service.ts
- Uses `@tinyops/email` templates instead of hardcoded text — passes `severity` prop
- Has access to `NotificationsService` for creating in-app notifications alongside emails
- Receives `appUrl` (FRONTEND_URL) in the job data — never reads env vars directly in the processor

After migration, delete the standalone worker file and remove `createPaymentFailureEmailWorker()` from `worker-main.ts`.

Register the queue in `NotificationsModule`:
```typescript
BullModule.registerQueue({ name: 'payment-failure-emails' })
```

#### 5. Migrate PR Health digest to NestJS processor
**File**: `apps/api/src/modules/notifications/pr-health-digest.processor.ts`

Replace the standalone `apps/api/src/workers/pr-health-digest.worker.ts` and `pr-health-digest.service.ts`:
1. New `@Processor('pr-health-digest')` inside NestJS with a repeatable job
2. Creates in-app notifications for each finding (via NotificationsService)
3. The digest processor (Phase 4) aggregates these into the daily combined email at the org's timezone
4. `sendDigestForOrg()` is no longer needed — findings become notifications, digest processor handles email

**Transition plan:** In a single deployment:
1. The new NestJS processors are registered and start processing
2. Remove `createPrHealthDigestWorker()` and `createPaymentFailureEmailWorker()` calls from `worker-main.ts`
3. Clean up old repeatable jobs from Redis: `queue.removeRepeatableByKey()` for the old `0 9 * * *` cron
4. Delete the old standalone worker files

Fix the broken preferences link (line 107): remove the hardcoded URL. The new Layout component includes the correct preferences link via unsubscribe token.

#### 6. Update EmailProvider for rules engine
**File**: `apps/api/src/modules/integrations/providers/email.provider.ts`

Keep EmailProvider for the rules engine (user-configured "send email" actions). But update it to:
- Use `RESEND_API_KEY` env var
- Use Resend SDK instead of raw HTTP
- Add `html` support alongside `text`
- Update `from` to include display name: `TinyOps <noreply@tinyops.cc>`

#### 7. Add approval notifications
**File**: `apps/api/src/modules/approvals/approvals.service.ts`

After creating an approval request (around line 64):
```typescript
this.notificationsService.notify({
  orgId,
  category: 'approvals',
  title: `${requesterName} requested approval: ${ruleName}`,
  body: `Action: ${actionType}`,
  actionUrl: `/approvals/${approval.id}`,
  resourceType: 'approval',
  resourceId: approval.id,
  severity: 'warning',
  recipients: await this.recipientResolver.resolve(orgId, 'approvals'),
  emailTemplateId: 'approval-request',
  emailSubject: `${requesterName} requested approval: ${ruleName}`,
  emailData: { requesterName, ruleName, repoName, ... },
});
```

After approval/denial (around lines 100, 155):
```typescript
this.notificationsService.notify({
  category: 'approvals',
  title: `Approval ${status}: ${ruleName}`,
  ...
  recipients: [{ userId: requesterId, ... }], // notify the requester
  emailTemplateId: 'approval-response',
  ...
});
```

#### 8. Inject NotificationsService into existing modules
**Files**: Update module imports for TeamModule, BillingModule, ApprovalsModule, PrHealthModule to import NotificationsModule and inject NotificationsService.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Each service update**: Verify `notificationsService.notify()` is called with correct params when event fires
- **EmailProvider**: Verify uses Resend SDK, sends `html` field, uses display name in from
- **Payment failure worker**: Verify renders correct template tier based on job data

#### Integration Tests
- **Team invitation**: Create invitation → verify notification created + email queued with correct template
- **Payment failure**: Trigger payment failure → verify in-app notification + email with tier 1 template
- **Approval request**: Create approval → verify all approvers get notification + email
- **Approval response**: Approve → verify requester gets notification + email

### Success Criteria

#### Automated Verification
- [ ] No more references to old `sendEmail()` helper in team.service.ts
- [ ] `EMAIL_API_KEY` renamed to `RESEND_API_KEY` everywhere
- [ ] All existing tests still pass
- [ ] New integration tests pass

#### Manual Verification
- [ ] Send a test team invitation → branded HTML email received (not plain text)
- [ ] Trigger payment failure → branded HTML email with correct tier
- [ ] Create approval request → approvers receive email notification
- [ ] PR Health digest → arrives at org timezone, not hardcoded UTC

---

## Phase 7: P1 & P2 Templates

### Overview
Build the remaining 6 templates (3 P1 + 3 P2) and connect them to their respective services.

### Implementation

#### P1 Templates

##### 1. PR Health Digest (upgraded)
**File**: `packages/email/src/templates/pr-health-digest.tsx`

Replaces the plain-text digest with the UX review blueprint:
- MetricRow: health score, PRs merged, issues detected (color-coded)
- AlertBox (warning, only if issues): top 5 issues with PR links
- Repository list with status dots and health percentages
- Primary CTA: "View full report" → PR Health dashboard
- Secondary link: "Manage digest settings"

**Props**: `firstName`, `date`, `healthScore`, `mergedCount`, `issueCount`, `issues[]`, `repos[]`, `appUrl`, `unsubscribeUrl`

**Finding description rewriting:** The digest service must translate internal finding names to plain language before passing to the template. Map: `stale_pr` → "PR #{n} has been open for {days} days", `oversized_pr` → "PR #{n} has {lines} lines changed. Consider splitting.", `missing_tests` → "PR #{n} has no test files changed." Each finding links directly to the specific PR URL, not the generic dashboard.

##### 2. Approval Response
**File**: `packages/email/src/templates/approval-response.tsx`

**Subject (approved)**: "Approved: {ruleName}"
**Subject (denied)**: "Denied: {ruleName}"

Structure:
- StatusIndicator: "APPROVED" (success) or "DENIED" (danger)
- h1: "Your request was {approved/denied}"
- DataCard: rule name, responded by, response time, comment (if any)
- If approved + execution succeeded: "The rule has been enabled."
- If approved + execution failed: AlertBox (danger) with error
- Primary CTA: "View details" → approval page

**Props**: `status`, `ruleName`, `responderName`, `respondedAt`, `comment`, `executionStatus`, `approvalId`, `appUrl`, `unsubscribeUrl`

##### 3. Usage Approaching Limits
**File**: `packages/email/src/templates/usage-limit.tsx`

**Subject**: "You've used {percentage}% of your daily executions"
**Preview**: "Upgrade to keep your automation running."

Structure:
- StatusIndicator: "USAGE WARNING" (warning)
- h1: "Approaching your plan limit"
- MetricRow: current usage / limit, percentage
- Body: "Your team has used {used} of {limit} daily executions. Upgrade to {nextPlan} for {nextLimit}."
- Primary CTA: "Upgrade plan" → billing settings
- Caption: "Current plan: {planName}"

**Props**: `firstName`, `planName`, `used`, `limit`, `percentage`, `nextPlan`, `nextLimit`, `appUrl`, `unsubscribeUrl`

#### P2 Templates

##### 4. Rule Failure Alert
**File**: `packages/email/src/templates/rule-alert.tsx`

**Subject**: "Rule failed: {ruleName}"

Structure:
- StatusIndicator: "RULE FAILURE" (danger)
- h1: "Your rule stopped working"
- DataCard: rule name, last error, failed at, failure count
- CodeBlock: error message (truncated)
- If circuit breaker tripped: AlertBox (danger) explaining auto-disable
- Primary CTA: "View rule" → rule editor

**Props**: `ruleName`, `errorMessage`, `failedAt`, `failureCount`, `circuitBreakerTripped`, `ruleId`, `appUrl`, `unsubscribeUrl`

##### 5. Integration Issue
**File**: `packages/email/src/templates/integration-issue.tsx`

**Subject**: "Action needed: {providerName} connection issue"

Structure:
- StatusIndicator: "CONNECTION ISSUE" (warning)
- h1: "{providerName} needs reconnection"
- Body: reason (token expired, API error, access revoked)
- DataCard: integration, status, affected rules count
- Primary CTA: "Reconnect {providerName}" → integrations settings

**Props**: `providerName`, `reason`, `affectedRuleCount`, `appUrl`, `unsubscribeUrl`

##### 6. Cost Guard Alert
**File**: `packages/email/src/templates/cost-guard-alert.tsx`

**Subject**: "Budget alert: {budgetName} at {percentage}%"

Structure:
- StatusIndicator: severity based on threshold (80%=warning, 100%=danger)
- h1: "Budget threshold exceeded"
- MetricRow: current spend, budget limit, percentage
- DataCard: budget name, period, top spending services
- Primary CTA: "View spending breakdown" → cost guard dashboard

**Props**: `severity`, `budgetName`, `currentSpend`, `budgetLimit`, `percentage`, `topServices[]`, `appUrl`, `unsubscribeUrl`

##### 7. Deploy Safety Alert
**File**: `packages/email/src/templates/deploy-safety-alert.tsx`

**Subject**: "Risky deployment detected: {serviceName}"

Structure:
- StatusIndicator: severity based on risk level (warning or danger)
- h1: "Deployment needs attention"
- DataCard: who deployed, which service, which environment, commit SHA (monospace), timestamp
- AlertBox: what the risk is (outside business hours, Friday after 4 PM, etc.)
- Primary CTA: "Review deployment" → deploy safety dashboard
- Secondary link: "Roll back" (if applicable)

**Props**: `severity`, `deployerName`, `serviceName`, `environment`, `commitSha`, `riskReason`, `deployedAt`, `appUrl`, `unsubscribeUrl`

##### 8. Policy Violation Alert
**File**: `packages/email/src/templates/policy-violation.tsx`

**Subject**: "Policy violation: {policyName} on {repoName}"

Structure:
- StatusIndicator: "POLICY VIOLATION" (danger for block-level, warning for advisory)
- h1: "Policy check failed"
- DataCard: policy name, repository, PR number, enforcement level, violation message
- CodeBlock: condition details (truncated)
- Primary CTA: "View violation details" → policy evaluation page

**Props**: `severity`, `policyName`, `repoName`, `prNumber`, `enforcementLevel`, `violationMessage`, `appUrl`, `unsubscribeUrl`

#### 9. Register all new templates in registry

#### 10. Connect to services

**Rule failures**: In `worker-main.ts`, after execution failure (around line 328-343), enqueue a job to a `notification-triggers` BullMQ queue with the failure data `{ orgId, ruleId, ruleName, errorMessage, failedAt, failureCount }`. A NestJS `@Processor('notification-triggers')` picks up the job and calls `notificationsService.notify()` with `category: 'rule_alerts'`, `suppressionKey: 'rule-failure:{ruleId}'`. This maintains the process boundary — `worker-main.ts` stays standalone, notification logic stays in NestJS.

**Integration issues**: In `integrations.service.ts`, after health check failure or credential validation failure, call `notificationsService.notify()` with `category: 'integration_issues'`, `suppressionKey: 'integration-issue:{provider}:{orgId}'`.

**Cost Guard**: If cost guard pack exists — connect to its alert logic. If not, defer until cost guard events are implemented.

**Usage limits**: In billing or execution tracking code, check if daily execution count > 80% of plan limit. If yes, notify with `category: 'billing'` and `suppressionKey: 'usage-limit:{orgId}'` (once per day max).

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **Each template**: Same rendering tests as Phase 3 (valid HTML, CTA, unsubscribe, under 100KB)
- **PR Health Digest**: Verify MetricRow renders with correct color coding
- **Rule Alert**: Verify circuit breaker AlertBox appears only when prop is true

#### Integration Tests
- **Rule failure → email**: Trigger rule failure → verify notification + email with rule-alert template
- **Suppression**: Trigger same rule failure twice within 1 hour → verify only one email

### Success Criteria

#### Automated Verification
- [ ] All 6 new template tests pass
- [ ] All service integration tests pass
- [ ] Full test suite green

#### Manual Verification
- [ ] Each template renders correctly in React Email preview
- [ ] Rule failure triggers branded email to rule creator
- [ ] PR Health digest shows metrics with color coding

---

## Phase 8: In-App Notification Center

### Overview
Build the global notification center UI — bell icon in the dashboard header, dropdown with notification list, category filtering, and mark-as-read functionality.

### Implementation

#### 1. Global notification bell
**File**: `apps/web/src/components/notifications/notification-center.tsx`

Replaces the PR-Health-specific notification bell with a global one. Placed in the dashboard header layout.

Features:
- Bell icon with unread count badge (red dot, animated spring entrance)
- Click opens dropdown panel (320px wide, max 400px height, scrollable)
- Header: "Notifications" + "Mark all read" link (with 5-second undo toast: "All marked as read. [Undo]")
- Category filter tabs: All, Approvals, Alerts, Team, Billing
- Notification items: unread dot, severity icon, title, body (truncated), relative timestamp with timezone ("3m ago", "2h ago", "Apr 30, 2:15 PM PST"), click → navigate to actionUrl
- Polls unread count every 30 seconds AND refetches on window focus (prevents stale state after tab switching)

**Motion design:**
- Dropdown entrance: scale 0.95→1.0 + opacity 0→1, 200ms ease-out, transform-origin top-right
- Notification items: 30ms staggered entrance animation on open
- Mark-as-read: unread dot fades out (300ms), item slides slightly left
- Dismiss: item slides out right with 200ms ease-in, remaining items close gap smoothly

**Frontend states:**
- **Loading:** Skeleton matching notification item layout (3 placeholder rows with shimmer)
- **Error (API unreachable):** "Couldn't load notifications. [Retry]" with retry button
- **Empty state (new user):** "All caught up. Notifications appear here when your rules run, approvals need attention, or something needs your action."
- **Empty state (returning user):** "No new notifications." with success checkmark

**Keyboard navigation:**
- Arrow Up/Down to navigate items, Enter to open, Escape to close dropdown
- Focus trap: Tab cycles within dropdown while open
- Screen reader: `role="dialog"`, `aria-label="Notifications"`, items use `role="listbox"` pattern

**Notification item interaction states:**
- Default: bg-transparent
- Hover: bg-surface-tertiary/50 transition 150ms
- Active/pressed: bg-surface-tertiary/80
- Unread: bold title + accent dot
- Read: normal weight title, no dot

**Mobile behavior:** On screens < 640px, clicking the bell navigates to the full `/notifications` page via standard Next.js router push (no custom transition). The dropdown is desktop-only. The unread badge persists in the mobile header/navbar so users can return to the notification page from any screen. Title truncation in the dropdown: 2 lines max with ellipsis. Full title visible on the `/notifications` page.

#### 2. Add notification bell to dashboard header
**File**: `apps/web/src/components/dashboard/header.tsx`

The dashboard layout (`apps/web/src/app/(dashboard)/layout.tsx`) uses a `Sidebar` + `DashboardContent` + `Header` structure with `SidebarProvider` and `CommandPaletteProvider` context wrappers. The `Header` component (at `apps/web/src/components/dashboard/header.tsx`) has a right-side flex container (line 66) with the command palette search button and `TimeAwarenessIndicator`.

Add `<NotificationCenter />` into the header's right-side flex container, between the search button and `TimeAwarenessIndicator`:

```tsx
<div className="flex items-center gap-3">
  <button onClick={openCommandPalette} ...>...</button>
  <NotificationCenter />  {/* NEW — bell icon with dropdown */}
  <TimeAwarenessIndicator />
</div>
```

Also add `/notifications` to the header title map (line 10-26):
```typescript
'/notifications': 'Notifications',
```

#### 3. Full notifications page (required — dropdown "View all" links here)
**File**: `apps/web/src/app/(dashboard)/notifications/page.tsx`

Full-page notification history with:
- All notifications (paginated, 20 per page)
- Category filter sidebar
- "Only show unread" toggle
- Accessible via "View all" link in dropdown and as a direct route
- Same loading/error/empty states as the dropdown
- Timestamps include timezone (user's org timezone)

#### 4. Real-time unread polling
**File**: `apps/web/src/hooks/use-notifications.ts`

Custom hook that:
- Fetches unread count on mount
- Polls every 30 seconds
- Provides `notifications`, `unreadCount`, `markRead`, `markAllRead`
- Uses SWR or React Query pattern with stale-while-revalidate

### Tests (write alongside implementation — TDD)

#### Unit Tests
- **NotificationCenter component**: Renders bell icon, shows badge with count, opens dropdown on click, renders notification items
- **useNotifications hook**: Fetches on mount, polls at interval, updates on markRead

### Success Criteria

#### Automated Verification
- [ ] Component renders without errors
- [ ] Hook tests pass with mocked API

#### Manual Verification
- [ ] Bell icon appears in dashboard header
- [ ] Badge shows correct unread count
- [ ] Clicking notification navigates to correct page
- [ ] "Mark all read" clears the badge
- [ ] Dropdown closes when clicking outside

---

## Phase 9: Additional Email Types, Missing Flows & UX Completeness

### Overview
Build the missing emails identified by reviews, add the setup confirmation flow, handle security alert category, specify deep-link auth behavior, and address all remaining consumer/UX findings.

### Implementation

#### 0. Setup confirmation notifications (closes the "dead zone" between setup and first digest)
After a user connects an integration (e.g., GitHub), immediately send an in-app notification:
```
"GitHub connected. 3 repos found. Your first PR Health digest will arrive tomorrow at 9 AM PST."
```
This is triggered from the integrations service after successful credential validation. No email template needed — in-app only. Confirms the system is working during the gap between setup and first automated notification.

Similarly, after first rule creation:
```
"Rule '{ruleName}' created. It will run on its next trigger."
```

#### 0b. Security alert category resolution
The `security` category is listed as mandatory ("Always on") in preferences. To justify this:
- Add a **password changed** notification (in-app + email) triggered from the auth service when a user updates their password
- Add a **new login location** notification if login tracking is implemented (defer to v2 if not)
- At minimum, the password-changed notification makes the mandatory category non-empty

If no security events are implemented in this phase, **remove `security` from the mandatory list** and add it as a normal category with default=on. Having a locked category with no content erodes trust.

#### 0c. Deep-link auth redirect flow
Every email CTA links to authenticated dashboard pages (e.g., `/approvals/{id}`). When a logged-out user clicks:
1. Next.js middleware redirects to `/login?returnUrl=/approvals/{id}`
2. After successful login, redirect to the `returnUrl` (not the generic dashboard)
3. Verify this flow works for: approval requests, rule editors, billing settings, PR health dashboard

This is a configuration check, not new code — Next.js `next-auth` supports `callbackUrl`. Verify it preserves deep links from email CTAs.

#### 1. Invitation Expiry Reminder
**File**: `packages/email/src/templates/invitation-reminder.tsx`

Sent 2 days before invitation expires (day 5 of 7).
**Subject**: "Reminder: Your invitation to {orgName} expires in 2 days"

New worker or cron job: scan for pending invitations expiring within 48 hours, send reminder.

#### 2. Member Joined Notification
No new template needed — use in-app notification only:
```typescript
notificationsService.notify({
  category: 'team_updates',
  title: `${memberName} joined ${orgName}`,
  ...
  // No emailTemplateId — in-app only by default
});
```

#### 3. Integration Health Restored
**File**: `packages/email/src/templates/integration-restored.tsx`

Sent when a previously-broken integration passes health check again.
**Subject**: "{providerName} connection restored"
Closes the loop on integration issue alerts.

#### 4. Approval Expiry Warning
In-app notification 12 hours before approval expires (at 60h of 72h window).

#### 5. Rule First Success
In-app notification when a newly created rule executes successfully for the first time. Trust-building moment.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Each new template: standard rendering tests

### Success Criteria

#### Automated Verification
- [ ] All template tests pass
- [ ] Invitation reminder cron runs without error

#### Manual Verification
- [ ] Invitation reminder arrives 2 days before expiry
- [ ] Integration restored email arrives after reconnection

---

## Phase 10: Complete Resend Configuration & Deployment

### Overview
End-to-end Resend setup, environment configuration, webhook registration, domain verification, Vercel domain check, and production readiness. This phase covers **every Resend configuration step** needed to make emails work perfectly.

### Resend Configuration Checklist

Resend requires several pieces working together. Here's everything:

| Component | Status | What's Needed |
|-----------|--------|---------------|
| Resend account | Done | Already created |
| Domain added (tinyops.cc) | Done | Already added to Resend |
| DNS records (SPF, DKIM) | Done | Already verified on GoDaddy |
| DMARC record | **Check** | Recommended but may not be set |
| API key (sending) | **Create** | Need a "Sending access" key scoped to tinyops.cc domain |
| Webhooks | **Create** | Need to register webhook endpoint for delivery tracking |
| Webhook signing secret | **Create** | Generated when webhook is created — needed for signature verification |
| MX record (for bounce handling) | **Check** | Resend may require this for proper bounce/complaint feedback |
| Open/click tracking | **Configure** | Enable per-domain in Resend dashboard or via API |

### Implementation

#### 1. Resend API Keys — what we need and why

Resend supports two API key types:
- **Full access**: Can create, delete, get, and update any resource (domains, keys, webhooks)
- **Sending access**: Can only send emails, optionally restricted to a specific domain

**We need TWO keys:**

| Key | Permission | Purpose | Where it goes |
|-----|-----------|---------|---------------|
| `RESEND_API_KEY` | Sending access, scoped to tinyops.cc | Used by the API server to send emails via SDK | Railway API service env var |
| (Admin key) | Full access | One-time setup: create webhooks, verify domain, manage settings | Used locally during setup only, NOT stored in production |

**Webhook controller raw body access:** The NestJS webhook controller MUST use `@Req() req: RawBodyRequest<Request>` and access `req.rawBody` (a Buffer) for Svix signature verification. Do NOT use `@Body()` which gives parsed JSON — the signature check will fail on payloads with whitespace differences. The app already has `rawBody: true` enabled in `main.ts` line 15.

**How to create the keys:**

Option A — Resend Dashboard (simplest):
1. Go to resend.com/api-keys
2. Create "tinyops-sending" key with "Sending access" permission, restricted to tinyops.cc domain
3. Create "tinyops-admin" key with "Full access" (for setup only — can be deleted after webhook creation)

Option B — Resend API (programmatic):
```bash
# Create sending-only key scoped to domain
curl -X POST https://api.resend.com/api-keys \
  -H "Authorization: Bearer <admin-key>" \
  -H "Content-Type: application/json" \
  -d '{"name": "tinyops-sending", "permission": "sending_access", "domain_id": "<tinyops.cc-domain-id>"}'
```

To get the domain ID:
```bash
curl https://api.resend.com/domains \
  -H "Authorization: Bearer <admin-key>"
# Returns list with domain IDs
```

#### 2. Verify domain DNS records are complete

Domain `tinyops.cc` is verified on Resend. But we need to confirm ALL required records exist on GoDaddy:

**Check current records via Resend API:**
```bash
# Get domain details including DNS records and their verification status
curl https://api.resend.com/domains/<domain-id> \
  -H "Authorization: Bearer <admin-key>"
# Returns: DNS records array with type, name, value, status for each
```

**Required DNS records on GoDaddy:**

| Type | Name | Purpose | Status |
|------|------|---------|--------|
| TXT | `@` or specific | **SPF** — authorizes Resend to send from tinyops.cc | Should be verified |
| TXT | `resend._domainkey` or similar | **DKIM** — email authentication signature | Should be verified |
| TXT | `_dmarc` | **DMARC** — policy for failed authentication (recommended: `v=DMARC1; p=none; rua=mailto:dmarc@tinyops.cc`) | Check if exists |
| MX | As specified by Resend | **Bounce handling** — lets Resend receive bounce/complaint reports | Check if exists |
| CNAME | Tracking subdomain | **Open/click tracking** — if tracking is enabled | Optional |

**If any record is missing:** Add it on GoDaddy DNS management. The Resend API response from `domains.get()` tells you exactly what value each record needs.

**DMARC specifically:** If no DMARC record exists, add one. Start with a monitoring-only policy:
```
Type: TXT
Name: _dmarc
Value: v=DMARC1; p=none; rua=mailto:dmarc-reports@tinyops.cc
```

#### 3. Register Resend webhooks

Webhooks let us track what happens to emails after they're sent. Resend supports 16 event types. We should subscribe to the ones that matter for deliverability monitoring.

**Events to subscribe to:**

| Event | Why we need it |
|-------|---------------|
| `email.delivered` | Confirms email reached recipient's mail server |
| `email.bounced` | Permanent rejection — flag bad email addresses, stop sending |
| `email.complained` | Recipient marked as spam — **critical**: must unsubscribe them immediately |
| `email.delivery_delayed` | Temporary issues — monitor but don't act |
| `email.opened` | Track engagement (open rates) |
| `email.clicked` | Track CTA effectiveness (click-through rates) |
| `email.failed` | Sending errors — log for debugging |

**Create webhook via Resend API:**
```bash
curl -X POST https://api.resend.com/webhooks \
  -H "Authorization: Bearer <admin-key>" \
  -H "Content-Type: application/json" \
  -d '{
    "endpoint": "https://api.tinyops.cc/webhooks/resend",
    "events": [
      "email.delivered",
      "email.bounced",
      "email.complained",
      "email.delivery_delayed",
      "email.opened",
      "email.clicked",
      "email.failed"
    ]
  }'
# Response includes: { id, signing_secret }
# SAVE the signing_secret — it's RESEND_WEBHOOK_SECRET
```

**The signing secret** returned from webhook creation is used to verify incoming webhook payloads. Store it as `RESEND_WEBHOOK_SECRET` env var on Railway.

**Webhook endpoint implementation:**

**File**: `apps/api/src/modules/resend-webhook/resend-webhook.controller.ts` (new)
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts` (new)
**File**: `apps/api/src/modules/resend-webhook/resend-webhook.module.ts` (new)

Pattern from Clavo reference implementation. Uses `svix` npm package for signature verification:

```typescript
// Verify webhook signature
import { Webhook } from 'svix';
const svixWebhook = new Webhook(process.env.RESEND_WEBHOOK_SECRET);
const event = svixWebhook.verify(rawBody, {
  'svix-id': headers['svix-id'],
  'svix-timestamp': headers['svix-timestamp'],
  'svix-signature': headers['svix-signature'],
});
```

**Event handling logic:**
- `email.delivered` → Update `notifications.emailSentAt` confirmation
- `email.bounced` → Log bounce, mark user email as invalid, prevent future sends
- `email.complained` → **Auto-unsubscribe** the user from all non-mandatory email categories. This is critical for domain reputation.
- `email.opened` / `email.clicked` → Store for analytics (optional: update notification record)
- `email.failed` → Log error for debugging
- `email.delivery_delayed` → Log, no action needed

**Add `svix` dependency:**
```bash
pnpm --filter api add svix
```

Register module in `app.module.ts`.

#### 4. Open/click tracking configuration

Enable tracking on the domain via Resend API:
```bash
# Check current tracking status
curl https://api.resend.com/domains/<domain-id> \
  -H "Authorization: Bearer <admin-key>"
# Look for: open_tracking, click_tracking fields

# If a tracking subdomain CNAME is needed, add it on GoDaddy
# The domain.get() response tells you what CNAME value to add
```

**Note:** Open tracking works by inserting a tiny tracking pixel. Click tracking rewrites links through a Resend subdomain. Both are standard but:
- Open tracking is unreliable (blocked by many email clients)
- Click tracking may look suspicious to security-conscious users if the subdomain is `track.resend.com` instead of a custom subdomain
- Configure a custom tracking subdomain if Resend supports it (e.g., `track.tinyops.cc`)

#### 5. Environment variables — complete list for Railway (API service)

```bash
# === Email (Resend) - ALL required env vars ===
RESEND_API_KEY=re_...                    # Sending-access key scoped to tinyops.cc
RESEND_WEBHOOK_SECRET=whsec_...          # From webhook creation response (svix signing secret)
EMAIL_ENABLED=true                        # Master toggle (set false to disable all email)
EMAIL_FROM=TinyOps <noreply@tinyops.cc>  # Display name + verified sending address
FRONTEND_URL=https://tinyops.cc          # For CTA links and unsubscribe URLs in emails
```

**For local development** (apps/api/.env.local):
```bash
RESEND_API_KEY=re_test_...               # Use Resend test key or sandbox
RESEND_WEBHOOK_SECRET=whsec_test_...     # Not needed locally unless testing webhooks
EMAIL_ENABLED=false                       # Don't send real emails in dev
EMAIL_FROM=TinyOps <noreply@tinyops.cc>
FRONTEND_URL=http://localhost:3000
```

#### 6. Update .env.example
**File**: `apps/api/.env.example`

Add:
```
# Email (Resend)
RESEND_API_KEY=re_...
RESEND_WEBHOOK_SECRET=whsec_...
EMAIL_ENABLED=true
EMAIL_FROM=TinyOps <noreply@tinyops.cc>
```

Remove any references to `EMAIL_API_KEY` (old name).

#### 7. Database migration on Railway
Apply the migration with: `DATABASE_URL=<railway-url> pnpm --filter @tinyops/db db:migrate`

#### 8. Check Vercel domain configuration
Emails link to `tinyops.cc` (unsubscribe page, CTA deep links, etc.). Verify:
- [ ] `tinyops.cc` and/or `app.tinyops.cc` is configured as a domain on the Vercel project
- [ ] DNS records on GoDaddy point correctly to Vercel (CNAME or A records)
- [ ] The unsubscribe route (`/unsubscribe/[token]`) resolves correctly on the production domain
- [ ] The webhook route (`/webhooks/resend`) on `api.tinyops.cc` is accessible from the internet
- [ ] If any domain/DNS changes are needed, use the **Vercel CLI** (`vercel domains add`, `vercel dns add`, etc.) — not the dashboard

Commands to check and configure via Vercel CLI:
```bash
# Check current domains on the project
vercel domains ls

# Add domain if not present
vercel domains add tinyops.cc

# Check DNS configuration
vercel domains inspect tinyops.cc

# Add DNS record if needed (example)
vercel dns add tinyops.cc @ A <vercel-ip>
```

If the frontend is already deployed and accessible at `tinyops.cc`, no changes are likely needed — new routes (`/unsubscribe/[token]`) are handled automatically by Next.js. But verify before launch.

#### 9. Send test emails & verify end-to-end

**Test sequence:**
1. Send a test welcome email to the owner's address
2. Send a test invitation email
3. Send a test payment-failed email (tier 1)
4. Verify rendering in Gmail web, Gmail mobile, Apple Mail
5. Verify unsubscribe link works (lands on preference page, toggles work)
6. Verify email headers: check SPF pass, DKIM pass, DMARC pass
7. Verify "TinyOps" display name shows in inbox (not bare noreply@)
8. Verify webhook fires on delivery (check API logs or Resend dashboard webhook logs)
9. Verify webhook fires on open (open the email, check webhook delivery)
10. Verify CTA links go to correct production URLs

**Deliverability checks:**
```bash
# Use Resend API to check domain health
curl https://api.resend.com/domains/<domain-id> \
  -H "Authorization: Bearer <admin-key>"
# All DNS records should show status: "verified"
```

Also check:
- [ ] Send to a Gmail address — does it land in inbox or promotions/spam?
- [ ] Send to an Outlook address — does it render correctly?
- [ ] Check email headers for `Authentication-Results` showing `spf=pass`, `dkim=pass`, `dmarc=pass`

### Success Criteria

#### Automated Verification
- [ ] API starts on Railway with all new env vars
- [ ] Migration applies to production DB
- [ ] Health check passes
- [ ] Webhook endpoint responds 200 to Resend's test ping
- [ ] `svix` signature verification works (rejects tampered payloads)

#### Manual Verification
- [ ] Resend domain shows all DNS records as "verified"
- [ ] Test email received in inbox (not spam)
- [ ] Email renders correctly in Gmail web + mobile
- [ ] Email renders correctly in Apple Mail
- [ ] Unsubscribe link works from email
- [ ] "TinyOps" display name shows in inbox (not bare noreply@)
- [ ] SPF/DKIM/DMARC all pass (check email headers: `Authentication-Results`)
- [ ] Webhook delivery visible in Resend dashboard after test email
- [ ] `email.delivered` event received by API
- [ ] `email.complained` event auto-unsubscribes user (test with Resend's manual retry)
- [ ] CTA links in email resolve to correct production pages

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1. Email Package | Design tokens, client mock, component rendering | Template HTML validation |
| 2. DB Schema | Type compilation, preference defaults | Migration application |
| 3. P0 Templates | Each template rendering (5 templates × multiple scenarios) | Cross-template consistency |
| 4. Notification Service | notify(), suppression, preferences, recipient resolver | Full notification flow |
| 5. Unsubscribe | Token generation, endpoint responses | End-to-end unsubscribe flow |
| 6. Consolidation | Service updates call notify() correctly | Invitation, payment, approval flows |
| 7. P1/P2 Templates | Each template rendering (6 templates) | Rule failure → email flow |
| 8. Notification Center | Component rendering, hook behavior | N/A (UI testing) |
| 9. Additional Emails | Template rendering | Reminder cron, restored notification |

## Performance Considerations

- **Email rendering is synchronous**: `@react-email/render` is sync. Do it in the BullMQ processor, not in the HTTP request handler. Never block API responses with email rendering.
- **Digest processor runs hourly**: Scans `notifications` table for unsent digest items. Index on `(userId, orgId, emailSentAt IS NULL, category)` ensures this is fast.
- **Suppression uses Redis**: Atomic `SET NX EX` — keys auto-expire via TTL. No cleanup needed. Memory impact is negligible (one key per active suppression, <1KB each). If Redis is unavailable, suppression is bypassed (allow-all).
- **Notification polling**: 30-second interval from frontend + refetch on window focus. At 100 concurrent users, that's ~200 requests/minute to a simple count query. Indexed query, sub-1ms. At scale, switch to WebSocket/SSE.
- **Email queue concurrency**: Set processor concurrency to 3 (not 5) with token-bucket rate limiter checking Redis counter. Resend Pro allows 10 req/sec — we stay well under with headroom for bursts.
- **Email retries**: 3 attempts with exponential backoff (2s, 4s, 8s). Retryable: 429/5xx/network. Permanent: 4xx. Failed jobs retained in BullMQ for inspection (removeOnFail: { count: 1000 }).
- **NestJS processor architecture**: Email and digest processors run inside the NestJS app process (not standalone workers). This adds ~50MB memory overhead but gives full DI access. Monitor process memory in Railway.

## Migration Notes

### Breaking Changes
- `EMAIL_API_KEY` env var renamed to `RESEND_API_KEY` — must update Railway before deploying
- New env vars required: `RESEND_WEBHOOK_SECRET`, `EMAIL_ENABLED`, `EMAIL_FROM`
- PR Health digest timing changes from 9 AM UTC to org timezone — users may get digest at different time on first day
- Standalone workers (`payment-failure-email.worker.ts`, `pr-health-digest.worker.ts`) replaced by NestJS processors — old worker files deleted, old repeatable BullMQ jobs cleaned up

### Backward Compatibility
- During transition: code checks both `RESEND_API_KEY` and `EMAIL_API_KEY` (prefer new)
- Old plain-text email format replaced by HTML — no way to opt back to plain text (nor should there be)
- EmailProvider for rules engine still works as before, just uses Resend SDK internally

### Data Migration
- No data migration needed — new tables are additive
- Existing notification bell (PR Health) is client-side localStorage — not affected
- Unsubscribe tokens are generated on-demand (no backfill needed)
- Old BullMQ repeatable jobs must be removed from Redis during deployment (Phase 6 transition plan)

### Deployment Order
1. Set new env vars on Railway (`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_ENABLED`, `EMAIL_FROM`)
2. Apply database migration
3. Deploy API with new NestJS processors + old worker removal in single release
4. Verify webhook endpoint is accessible at `api.tinyops.cc/webhooks/resend`
5. Register Resend webhook (Phase 10)
6. Send test emails and verify end-to-end

## References

- Business review: `.context/business-review-email.md`
- UX review: `.context/ux-review-email.md`
- Consumer review: `.context/consumer-review-email.md`
- Reference implementation: `/Users/okekejr/conductor/workspaces/mexico-venture-v1/chennai/packages/email/`
- GitHub issue: #4
- Email provider: `apps/api/src/modules/integrations/providers/email.provider.ts`
- Payment worker: `apps/api/src/workers/payment-failure-email.worker.ts`
- PR Health digest: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`
- Team service: `apps/api/src/modules/team/team.service.ts` (lines 24-38: duplicate sendEmail)
- Settings page: `apps/web/src/app/(dashboard)/settings/page.tsx` (line 48-55: tabs array, unchanged by redesign)
- Dashboard header: `apps/web/src/components/dashboard/header.tsx` (notification bell goes here, line 66 right-side flex container)
- Dashboard layout: `apps/web/src/app/(dashboard)/layout.tsx` (Sidebar + DashboardContent + Header structure, SidebarProvider + CommandPaletteProvider wrappers)
- Sidebar: `apps/web/src/components/dashboard/sidebar.tsx` (nav sections, `/notifications` route to be added)
- Sidebar context: `apps/web/src/contexts/sidebar-context.tsx`
- Old PR Health notification bell: `apps/web/src/components/pr-health/notification-bell.tsx` (client-side only, to be superseded by global notification center)
- DB schema: `packages/db/src/schema/` (19 tables, next migration: 0019)
- Organizations timezone: `packages/db/src/schema/organizations.ts` (line 18)
