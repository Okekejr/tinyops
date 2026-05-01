## AI Context Summary

- **Purpose**: Redesign all email templates — fix AI-slop patterns, add 3 missing templates, visual polish across 16 existing templates, refactor auth emails to use shared infrastructure
- **Use When**: Implementing issue #179 email template redesign
- **Key Components**: AlertBox, CtaButton, Layout, StatusIndicator, ProgressBar (new), StepList (new), password-reset template (new), oauth-login-help template (new), rule-execution template (new)
- **Critical Dependencies**: `@react-email/components`, `@react-email/render`, `resend` SDK, unsubscribe token system, notification preferences system
- **Common Patterns**: React Email components with inline styles, dark-first theme with light mode CSS fallback, severity-based status coloring, DataCard + InfoRow for structured data
- **Related Files**: `.context/reviews/issue-179-business-review.md`, `.context/reviews/issue-179-ux-review.md`, `.context/reviews/issue-179-consumer-review.md`, `.context/reviews/issue-179-redesign-plan.md`

# Issue #179 — Email Template Redesign Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 7 for email template rendering tests

## Overview

Redesign all 19 email templates (16 existing + 3 new) with visual improvements informed by Vercel, Wellfound, and Welcome to the Jungle email patterns. Fix the AlertBox `border-left` AI-slop pattern, remove unnecessary URL previews from CTA buttons, add ProgressBar visualizations for metrics, extract reusable StepList component, create 3 missing templates (password-reset, oauth-login-help, rule-execution), add footer frequency controls, refactor auth emails to use the shared email package, and add plain-text fallback generation.

## Current State Analysis

### What Exists (packages/email/)
- **16 React Email templates** in `packages/email/src/templates/`
- **11 reusable components** in `packages/email/src/components/`
- **Design token system** in `packages/email/src/components/styles.ts` — dark-first theme (#0A0A0F), emerald accent (#10B981), Inter font
- **Email client** in `packages/email/src/client.ts` — Resend SDK v4.1.2, HTML rendering, unsubscribe headers, idempotency
- **Queue-based delivery** via BullMQ — 3 concurrent workers, retry logic, rate limiting (8/sec), bounce tracking
- **Notification preferences** — per-user/org/category, immediate vs daily_digest, mandatory billing category
- **Unsubscribe system** — token-based (no auth needed), category-specific, frontend page at `/unsubscribe/[token]`
- **Dev server** configured: `email dev -p 3002 --dir src/templates`

### Key Discoveries
- AlertBox (`alert-box.tsx:24`) uses `borderLeft: '3px solid'` — the AI-slop left-border pattern that must be eliminated
- CtaButton (`cta-button.tsx:46-58`) renders raw URL in monospace below every button — unnecessary for a premium dev tool
- Auth emails (`apps/web/src/app/api/auth/forgot-password/route.ts:119-141`) bypass the email package entirely — direct `fetch()` to Resend API, no retry, no bounce tracking, plain text only
- Rule execution emails (`apps/api/src/modules/integrations/providers/email.provider.ts:34-39`) send plain text with no branding
- `packages/email/src/client.ts:46` only generates `html` — no `text` plain-text fallback
- MetricDisplay component exists but is unused across all templates
- No test files exist in `packages/email/`
- Welcome template (`welcome.tsx:48-59`) has inline numbered steps that should be a reusable component
- Unsubscribe controller (`unsubscribe.controller.ts`) has endpoints for enable/disable but NOT for frequency changes

### Templates Using AlertBox (8 of 16)
| Template | Line(s) | Severity |
|----------|---------|----------|
| `payment-failed.tsx` | 74-77, 81-84 | warning, danger |
| `plan-change.tsx` | 66-68 | warning |
| `invitation-reminder.tsx` | 40-42 | warning |
| `approval-request.tsx` | 60-62 | info |
| `approval-response.tsx` | 69-72 | danger |
| `rule-alert.tsx` | 53-56 | danger |
| `deploy-safety-alert.tsx` | 56-58 | warning/danger (dynamic) |
| `pr-health-digest.tsx` | 69-83 | warning |

## What We're NOT Doing

- Not rebuilding the email client, queue system, or Resend integration
- Not changing notification preference categories or frequency options
- Not adding new notification categories
- Not building an email preview UI in the dashboard (future feature)
- Not adding email analytics/tracking (open rates, click rates)
- Not changing email subjects or send triggers
- Not modifying the digest aggregation logic
- Not wiring the 8 currently unused templates to sending code (tracked in #190) — this plan only redesigns their visual appearance
- Not adding rate limiting to the unsubscribe controller (pre-existing gap, separate concern — tracked in new issue)
- Not adding expiry to unsubscribe tokens (pre-existing gap — tokens are permanent by design, separate concern)

## Implementation Approach

**7 phases**, ordered by dependency chain: design system changes first (components ripple to all templates), then new templates, then template-specific redesigns, then infrastructure.

---

## Phase 1: Component Design System Overhaul

### Overview
Redesign AlertBox, CtaButton, StatusIndicator, and Layout footer. These changes ripple to all templates automatically.

### Implementation

#### 1.1 AlertBox Redesign — Remove border-left
**File**: `packages/email/src/components/alert-box.tsx`
**Changes**: Replace `borderLeft: 3px solid` with full background tint, all-corner border-radius, 1px border with severity color, and severity icon prefix on title.

Replace the entire component:

```tsx
// Current (line 24): borderLeft: `3px solid ${styles.border}`
// Current (line 27): borderRadius: '0 6px 6px 0'

// New: Remove borderLeft, use full border-radius, add 1px border, add severity icon
const severityStyles: Record<Severity, { bg: string; border: string; titleColor: string; icon: string }> = {
  danger:  { bg: colors.dangerBg,  border: colors.danger,  titleColor: colors.danger,  icon: '✕' },
  warning: { bg: colors.warningBg, border: colors.warning, titleColor: colors.warning, icon: '⚠' },
  info:    { bg: colors.infoBg,    border: colors.info,    titleColor: colors.info,    icon: 'ℹ' },
};

// Section style changes:
// - Remove: borderLeft
// - Change: borderRadius from '0 6px 6px 0' to '8px'
// - Add: border: `1px solid ${styles.border}` (at 30% opacity via hex)
// - Keep: backgroundColor, padding, margin

// Title rendering changes:
// - Prepend severity icon: {styles.icon}{'  '}{title}
```

**Exact changes to `alert-box.tsx`:**
- Line 13-17: Add `icon` field to `severityStyles` map
- Line 24: Remove `borderLeft: \`3px solid ${styles.border}\``
- Line 26: Add `border: \`1px solid ${styles.border}\`` — use severity color at reduced opacity for subtlety
- Line 27: Change `borderRadius: '0 6px 6px 0'` → `borderRadius: '8px'`
- Line 37: Prepend icon: `{styles.icon}{'  '}{title}`

**Contrast verification (must check during implementation):**
- Danger: `#EF4444` border on `#451A1A` bg → high contrast, clearly visible
- Warning: `#F59E0B` border on `#45260E` bg → high contrast, clearly visible
- Info: `#60A5FA` border on `#172554` bg → moderate contrast, verify visually. If too subtle, use a slightly brighter blue `#93C5FD` for the info border.

#### 1.2 CtaButton — Conditional URL Preview
**File**: `packages/email/src/components/cta-button.tsx`
**Changes**: Add `showUrl` prop (default: `false`). Only render the URL text when `showUrl={true}`.

```tsx
interface CtaButtonProps {
  href: string;
  children: string;
  variant?: 'primary' | 'secondary';
  showUrl?: boolean; // NEW — default false
}
```

- Lines 46-58 (URL preview Text block): Wrap in `{showUrl && (...)}`
- Default behavior changes from always showing URL to never showing URL
- Auth templates will pass `showUrl={true}` explicitly

#### 1.3 StatusIndicator — Icon Support
**File**: `packages/email/src/components/status-indicator.tsx`
**Changes**: Replace the `●` dot with a status-specific unicode icon.

```tsx
// Use HTML entity references for maximum email client compatibility.
// Raw unicode chars (⚠, ✓) may render as boxes in Outlook on Windows.
// HTML entities are safer and render via the system font.
const statusIcons: Record<Status, string> = {
  success: '✓',   // &#x2713; — checkmark
  warning: '⚠',   // &#x26A0; — warning sign
  danger: '✕',    // &#x2715; — multiplication X
  info: 'ℹ',      // &#x2139; — info
  neutral: '●',   // &#x25CF; — filled circle (keep current)
};

// Line 30-32: Replace &#9679; with statusIcons[status]
// Line 30: Change fontSize from '8px' to '10px' (icons need slightly more space)
// Note: These unicode characters are supported in Outlook 2016+ and all web-based email clients.
// Outlook 2013 and earlier may show fallback glyphs. This is acceptable degradation — the label
// text alongside the icon still conveys the status.
```

#### 1.4 Layout Footer — Frequency Controls
**File**: `packages/email/src/components/layout.tsx`
**Changes**: Add optional `frequencyOptions` prop to render inline frequency toggle links.

```tsx
interface LayoutProps {
  preview: string;
  children: ReactNode;
  unsubscribeUrl?: string | null;
  category?: string;
  orgName?: string;
  roleName?: string;
  frequencyOptions?: {   // NEW
    current: 'immediate' | 'daily_digest';
    immediateUrl: string;
    digestUrl: string;
    disableUrl: string;
  } | null;
}
```

Add after the existing unsubscribe link section (after line 98):

```tsx
{frequencyOptions && category && (
  <Text style={{ ...footerExplanation, margin: '8px 0 0 0' }}>
    {'Receive '}
    {category}
    {': '}
    {frequencyOptions.current === 'immediate' ? (
      <span style={{ color: colors.textPrimary, fontWeight: 500 }}>Immediate</span>
    ) : (
      <Link href={frequencyOptions.immediateUrl} style={footerLink}>Immediate</Link>
    )}
    {' · '}
    {frequencyOptions.current === 'daily_digest' ? (
      <span style={{ color: colors.textPrimary, fontWeight: 500 }}>Daily</span>
    ) : (
      <Link href={frequencyOptions.digestUrl} style={footerLink}>Daily</Link>
    )}
    {' · '}
    <Link href={frequencyOptions.disableUrl} style={footerLink}>Never</Link>
  </Text>
)}
```

#### 1.5 Spacing Update — styles.ts
**File**: `packages/email/src/components/styles.ts`
**Changes**: Update section gap and DataCard divider color.

- Line 127 (`sectionGap`): Keep at `'32px'` (already correct)
- Line 133 (`hr`): Change `borderTop` color from `colors.rule` (#2D2D33) to `colors.borderSubtle` (#1F1F24) for subtler dividers within DataCards

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email typecheck` passes
- [ ] `pnpm --filter @tinyops/email build` succeeds
- [ ] Dev server (`pnpm --filter @tinyops/email dev`) launches and renders all templates

#### Manual Verification
- [ ] AlertBox has no visible left-border in any template — uses rounded bg tint + severity icon
- [ ] CtaButton no longer shows raw URL below buttons (except when `showUrl` is true)
- [ ] StatusIndicator shows ✓/⚠/✕/ℹ icons instead of plain dots
- [ ] All 16 existing templates still render correctly after component changes

---

## Phase 2: New Components

### Overview
Create ProgressBar and StepList reusable components.

### Implementation

#### 2.1 ProgressBar Component
**File**: `packages/email/src/components/progress-bar.tsx` (NEW)

```tsx
import { Section, Text } from '@react-email/components';
import { colors, text as textStyles } from './styles';

interface ProgressBarProps {
  percentage: number;
  label?: string;
  detail?: string;
  color?: string; // override auto-color
}

export function ProgressBar({ percentage, label, detail, color }: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, percentage));
  const autoColor = clamped >= 90 ? colors.danger : clamped >= 70 ? colors.warning : colors.accent;
  const fillColor = color ?? autoColor;

  // Handle edge cases: 0% (hide fill td) and 100% (hide empty td) to avoid
  // collapsed 0-width table cells in Outlook and full border-radius at 100%
  const showFill = clamped > 0;
  const showEmpty = clamped < 100;

  return (
    <Section style={{ margin: '16px 0' }}>
      {label && (
        <Text style={{ ...textStyles.label, margin: '0 0 8px 0' }}>{label}</Text>
      )}
      <table role="presentation" cellPadding="0" cellSpacing="0" width="100%"
        style={{ borderCollapse: 'collapse' as const }}>
        <tr>
          {showFill && (
            <td style={{
              backgroundColor: fillColor,
              width: `${clamped}%`,
              height: '6px',
              borderRadius: showEmpty ? '3px 0 0 3px' : '3px',
            }} />
          )}
          {showEmpty && (
            <td style={{
              backgroundColor: colors.bgElevated,
              width: `${100 - clamped}%`,
              height: '6px',
              borderRadius: showFill ? '0 3px 3px 0' : '3px',
            }} />
          )}
        </tr>
      </table>
      {detail && (
        <Text style={{ ...textStyles.caption, margin: '6px 0 0 0' }}>{detail}</Text>
      )}
    </Section>
  );
}
```

#### 2.2 StepList Component
**File**: `packages/email/src/components/step-list.tsx` (NEW)

Extract from `welcome.tsx:48-59`:

```tsx
import { Text } from '@react-email/components';
import { text as textStyles, colors } from './styles';

interface StepListProps {
  steps: string[];
}

export function StepList({ steps }: StepListProps) {
  if (steps.length === 0) return null;

  return (
    <>
      {steps.map((step, i) => (
        <Text
          key={i}
          style={{
            ...textStyles.body,
            margin: i === steps.length - 1 ? '0 0 24px 0' : '0 0 8px 0',
          }}
        >
          <span style={{ color: colors.accent, fontWeight: 600 }}>{i + 1}.</span>
          {' '}
          {step}
        </Text>
      ))}
    </>
  );
}
```

#### 2.3 Export New Components
**File**: `packages/email/src/index.ts`

Add after line 16:
```tsx
export { ProgressBar } from './components/progress-bar';
export { StepList } from './components/step-list';
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email typecheck` passes
- [ ] `pnpm --filter @tinyops/email build` succeeds

#### Manual Verification
- [ ] ProgressBar renders a horizontal bar with correct fill percentage
- [ ] ProgressBar auto-colors: green (<70%), amber (70-89%), red (90%+)
- [ ] StepList renders numbered steps with accent-colored numbers

---

## Phase 3: New Templates (3)

### Overview
Create password-reset, oauth-login-help, and rule-execution templates. These are currently either plain-text or don't exist.

### Implementation

#### 3.1 Password Reset Template
**File**: `packages/email/src/templates/password-reset.tsx` (NEW)

Design: Vercel-minimal. No greeting by name (security). Single CTA. URL shown (security — user should verify domain).

```tsx
import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text } from '../components/styles';

export interface PasswordResetProps {
  resetUrl: string;
  expiresIn: string;
}

export function PasswordReset({ resetUrl, expiresIn }: PasswordResetProps) {
  return (
    <Layout preview="Reset your TinyOps password">
      <Text style={text.h1}>Reset your password</Text>
      <Text style={text.body}>
        We received a request to reset the password for your TinyOps account.
      </Text>

      <CtaButton href={resetUrl} showUrl>Reset password</CtaButton>

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '0 0 0 0' }}>
        This link expires in {expiresIn}.
      </Text>

      <Divider />

      <Text style={text.bodySmall}>
        Didn&apos;t request this? You can safely ignore this email. Your password
        won&apos;t be changed.
      </Text>
    </Layout>
  );
}

PasswordReset.PreviewProps = {
  resetUrl: 'https://tinyops.cc/reset-password?token=abc123def456',
  expiresIn: '1 hour',
} satisfies PasswordResetProps;

export default PasswordReset;
```

Key decisions:
- No `unsubscribeUrl` — transactional, not preference-based
- No `firstName` — impersonal for security
- `showUrl={true}` on CtaButton — user should verify domain
- No StatusIndicator — not a status email
- **Out-of-scope note**: The forgot-password success page in the web app should show "Check your spam folder" and a rate-limited "Resend" link. This is a frontend UI change, not an email template change, so it's tracked here as a follow-up but not implemented in this PR.
- **Design decision**: No masked email ("j***@example.com") shown in the password reset template — the email is already being received by the correct address, so showing it adds visual noise without value. The minimal Vercel-style approach is preferred.

#### 3.2 OAuth Login Help Template
**File**: `packages/email/src/templates/oauth-login-help.tsx` (NEW)

```tsx
import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface OauthLoginHelpProps {
  provider: string;
  loginUrl: string;
  appUrl: string;
}

export function OauthLoginHelp({ provider, loginUrl, appUrl }: OauthLoginHelpProps) {
  return (
    <Layout preview={`Sign in to TinyOps with ${provider}`}>
      <Text style={text.h1}>Sign in with {provider}</Text>
      <Text style={text.body}>
        Your TinyOps account is connected to {provider}. No password is needed.
      </Text>

      <CtaButton href={loginUrl}>Sign in with {provider}</CtaButton>

      <AlertBox severity="info" title="How to sign in">
        {`Visit ${appUrl}/login and click "Continue with ${provider}" to access your account.`}
      </AlertBox>

      <Text style={text.bodySmall}>
        Didn&apos;t request this? You can safely ignore this email.
      </Text>
    </Layout>
  );
}

OauthLoginHelp.PreviewProps = {
  provider: 'GitHub',
  loginUrl: 'https://tinyops.cc/login',
  appUrl: 'https://tinyops.cc',
} satisfies OauthLoginHelpProps;

export default OauthLoginHelp;
```

Key decisions:
- No `unsubscribeUrl` — transactional
- No `showUrl` on CTA — login page URL is not security-sensitive
- Uses redesigned AlertBox (info severity) for step-by-step guidance

#### 3.3 Rule Execution Template
**File**: `packages/email/src/templates/rule-execution.tsx` (NEW)

Branded wrapper for user-defined content. This is the viral email — sent to people who may not be TinyOps users.

```tsx
import { Text, Link } from '@react-email/components';
import { Layout } from '../components/layout';
import { DataCard } from '../components/data-card';
import { InfoRow } from '../components/info-row';
import { CtaButton } from '../components/cta-button';
import { Divider } from '../components/divider';
import { text, colors } from '../components/styles';

export interface RuleExecutionProps {
  ruleName: string;
  body: string;
  firedAt: string;
  repoName?: string;
  executionUrl?: string;
  orgName: string;
  appUrl: string;
}

export function RuleExecution({
  ruleName,
  body,
  firedAt,
  repoName,
  executionUrl,
  orgName,
  appUrl,
}: RuleExecutionProps) {
  return (
    <Layout
      preview={`Rule notification: ${ruleName}`}
      orgName={orgName}
    >
      <Text style={{ ...text.h3, margin: '0 0 4px 0' }}>Rule notification</Text>
      <Text style={text.h1}>{ruleName}</Text>
      <Text style={{ ...text.body, whiteSpace: 'pre-wrap' as const }}>
        {body}
      </Text>

      <DataCard>
        <InfoRow label="Rule" value={ruleName} />
        <Divider />
        <InfoRow label="Fired" value={firedAt} />
        {repoName && (
          <>
            <Divider />
            <InfoRow label="Repository" value={repoName} />
          </>
        )}
      </DataCard>

      {executionUrl && (
        <CtaButton href={executionUrl}>View in TinyOps</CtaButton>
      )}

      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '24px 0 0 0' }}>
        Sent by TinyOps on behalf of {orgName}.{' '}
        <Link href={appUrl} style={{ color: colors.accentText, textDecoration: 'underline' }}>
          What&apos;s TinyOps?
        </Link>
      </Text>
      <Text style={{ ...text.caption, textAlign: 'center' as const, margin: '4px 0 0 0', color: colors.textMuted }}>
        To stop receiving these notifications, contact {orgName}.
      </Text>
    </Layout>
  );
}

RuleExecution.PreviewProps = {
  ruleName: 'Notify on deploy failure',
  body: 'Deployment to production failed.\n\nService: api-gateway\nError: Health check timeout after 30s\n\nPlease investigate.',
  firedAt: 'Apr 30, 2026 at 4:12 PM PST',
  repoName: 'tinyops/api-gateway',
  executionUrl: 'https://tinyops.cc/rules/rule_abc123/executions/exec_xyz',
  orgName: 'TinyOps HQ',
  appUrl: 'https://tinyops.cc',
} satisfies RuleExecutionProps;

export default RuleExecution;
```

Key decisions:
- No `unsubscribeUrl` — rule execution emails go to arbitrary external addresses. Since these recipients aren't TinyOps users, they can't manage preferences via token. Instead, the footer includes: "To stop receiving these, contact {orgName}" — this satisfies CAN-SPAM's opt-out requirement by directing the recipient to the sending organization.
- "Sent by TinyOps on behalf of {orgName}" + "What's TinyOps?" link — viral footer
- `whiteSpace: 'pre-wrap'` on body — preserves user-authored line breaks
- Optional `executionUrl` — only shown if available

#### 3.4 Register New Templates
**File**: `packages/email/src/index.ts`

Add imports after line 16 (InvitationReminder, IntegrationRestored imports):
```tsx
import { PasswordReset } from './templates/password-reset';
import { OauthLoginHelp } from './templates/oauth-login-help';
import { RuleExecution } from './templates/rule-execution';
```

Add to the named exports (after line 38, IntegrationRestored):
```tsx
  PasswordReset, OauthLoginHelp, RuleExecution,
```

Add type exports (after line 55):
```tsx
export type { PasswordResetProps } from './templates/password-reset';
export type { OauthLoginHelpProps } from './templates/oauth-login-help';
export type { RuleExecutionProps } from './templates/rule-execution';
```

Add to templates registry (after line 78, 'integration-restored' entry):
```tsx
  'password-reset': { component: PasswordReset, from: 'transactional' },
  'oauth-login-help': { component: OauthLoginHelp, from: 'transactional' },
  'rule-execution': { component: RuleExecution, from: 'transactional' },
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email typecheck` passes with all 3 new templates
- [ ] `pnpm --filter @tinyops/email build` succeeds

#### Manual Verification
- [ ] All 3 templates render in dev server at port 3002
- [ ] Password reset: minimal layout, no greeting, CTA with URL shown, expiry note, disclaimer
- [ ] OAuth login help: provider-aware heading, CTA button, info AlertBox with instructions
- [ ] Rule execution: user content preserved with line breaks, branded DataCard, viral "What's TinyOps?" footer

---

## Phase 4: Template-Specific Redesigns

### Overview
Apply visual improvements to specific templates beyond the global component changes.

### Implementation

#### 4.1 Welcome — Use StepList Component
**File**: `packages/email/src/templates/welcome.tsx`

Replace lines 47-59 (inline numbered steps) with:
```tsx
import { StepList } from '../components/step-list';

// Replace lines 47-59 with:
<Text style={text.body}>Here&apos;s what to do first:</Text>
<StepList steps={[
  'Connect your GitHub repositories',
  'Configure your first rule',
  'Invite your team',
]} />
```

Remove `colors` from the import on line 7 (no longer needed in this file).

#### 4.2 Payment Failed — Attempt Progress Visualization
**File**: `packages/email/src/templates/payment-failed.tsx`

Add ProgressBar import. For the `first` and `retry` severity, add a visual progress bar showing attempt progression.

After the DataCard section (line 113), add for `first` and `retry` severity:
```tsx
import { ProgressBar } from '../components/progress-bar';

// After DataCard, before the conditional text blocks:
{(severity === 'first' || severity === 'retry') && (
  <ProgressBar
    percentage={(attemptNumber / 4) * 100}
    label="Payment attempts"
    detail={`Attempt ${attemptNumber} of 4`}
    color={severity === 'retry' ? colors.warning : colors.textTertiary}
  />
)}
```

#### 4.3 Usage Limit — Add ProgressBar
**File**: `packages/email/src/templates/usage-limit.tsx`

Add ProgressBar import. Add progress visualization after MetricRow (line 46):
```tsx
import { ProgressBar } from '../components/progress-bar';

// After MetricRow (line 46), before Text body:
<ProgressBar
  percentage={percentage}
  label="Daily execution usage"
  detail={`${used.toLocaleString()} of ${limit.toLocaleString()} executions`}
/>
```

#### 4.4 Cost Guard — Add ProgressBar + Service Breakdown
**File**: `packages/email/src/templates/cost-guard-alert.tsx`

Add ProgressBar import. Add progress visualization after MetricRow (line 50):
```tsx
import { ProgressBar } from '../components/progress-bar';

// After MetricRow (line 50), before DataCard:
<ProgressBar
  percentage={percentage}
  label="Budget consumption"
  detail={`${currentSpend} of ${budgetLimit}`}
/>
```

#### 4.5 Plan Change — Feature Comparison Redesign
**File**: `packages/email/src/templates/plan-change.tsx`

Replace the green "+" bullets (lines 71-85) with a DataCard showing features as structured data:

```tsx
// Replace lines 71-85 (upgrade feature display) with:
{isUpgrade && featuresChanged.length > 0 && (
  <DataCard>
    <Text style={{ ...text.h3, margin: '0 0 12px 0' }}>What you gained</Text>
    {featuresChanged.map((feature, i) => (
      <Text key={i} style={{ ...text.bodySmall, margin: '0 0 6px 0' }}>
        <span style={{ color: colors.success, fontSize: '10px' }}>✓</span>
        {'  '}
        {feature}
      </Text>
    ))}
  </DataCard>
)}
```

Replace lines 65-69 (downgrade AlertBox) with a DataCard showing lost features:
```tsx
{!isUpgrade && featuresChanged.length > 0 && (
  <DataCard>
    <Text style={{ ...text.h3, margin: '0 0 12px 0' }}>What changed</Text>
    {featuresChanged.map((feature, i) => (
      <Text key={i} style={{ ...text.bodySmall, margin: '0 0 6px 0' }}>
        <span style={{ color: colors.danger, fontSize: '10px' }}>✕</span>
        {'  '}
        {feature}
      </Text>
    ))}
  </DataCard>
)}
```

This removes the AlertBox dependency from plan-change.tsx entirely, replacing it with DataCard + structured checkmarks/crosses.

#### 4.6 PR Health Digest — Score Badge + Repo DataCards
**File**: `packages/email/src/templates/pr-health-digest.tsx`

Improve the repo list (lines 87-99) with DataCard per-repo instead of plain text:

```tsx
// Replace lines 87-99 (repo section) with:
{repos.length > 0 && (
  <>
    <Text style={{ ...text.h3, margin: '24px 0 12px 0' }}>Top repositories</Text>
    <DataCard>
      {repos.map((repo, i) => (
        <div key={i}>
          {i > 0 && <Divider />}
          <Section style={{ padding: '8px 0' }}>
            <Text style={{ ...text.body, margin: '0', fontWeight: 500 }}>
              <span style={{ color: scoreColor(repo.healthPercent), fontSize: '8px' }}>●</span>
              {'  '}
              {repo.name}
            </Text>
            <Text style={{ ...text.caption, margin: '2px 0 0 0' }}>
              {repo.healthPercent}% health · {repo.prCount} PRs merged
            </Text>
          </Section>
        </div>
      ))}
    </DataCard>
  </>
)}
```

Add `Section` to the import from `@react-email/components`.

#### 4.7 Daily Digest — Section Badge Styling
**File**: `packages/email/src/templates/daily-digest.tsx`

Style section headers (line 51-53) as badge-style elements:

```tsx
// Replace lines 51-53 with:
// Note: `display: inline-block` has limited Outlook support (Word rendering engine).
// The badge will render as a full-width block in Outlook — acceptable degradation.
// The content is still readable and the background/border still show.
<Text style={{
  ...text.h3,
  margin: '0 0 12px 0',
  backgroundColor: colors.bgRaised,
  display: 'inline-block' as const,
  padding: '4px 10px',
  borderRadius: '4px',
  border: `1px solid ${colors.borderSubtle}`,
}}>
  {section.label}
  {'  '}
  <span style={{ color: colors.textTertiary, fontWeight: 400 }}>
    {section.items.length + (section.overflowCount ?? 0)}
  </span>
</Text>
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email typecheck` passes
- [ ] `pnpm --filter @tinyops/email build` succeeds

#### Manual Verification
- [ ] Welcome template uses StepList (numbered steps, accent colors)
- [ ] Payment failed shows ProgressBar for attempt count
- [ ] Usage limit shows ProgressBar below MetricRow
- [ ] Cost guard shows ProgressBar for budget percentage
- [ ] Plan change upgrade shows ✓ features in DataCard, downgrade shows ✕ features
- [ ] PR Health digest repos render inside DataCard with health dots
- [ ] Daily digest section headers have badge-pill styling

---

## Phase 5: Infrastructure — Auth Email Refactor

### Overview
Refactor the forgot-password route to use `@tinyops/email` templates instead of raw `fetch()`.

### Implementation

#### 5.1 Refactor Forgot Password Route
**File**: `apps/web/src/app/api/auth/forgot-password/route.ts`

**Current state (lines 119-141):** Private `sendEmail()` function using raw `fetch()` to Resend API, sending plain text.

**Current state (lines 71-77):** GitHub-only OAuth email sending plain text inline.

**Current state (lines 104-107):** Password reset email sending plain text inline.

Replace the private `sendEmail` function (lines 119-141) and the inline email calls:

```tsx
// Add imports at top:
import { sendEmail } from '@tinyops/email';
import { PasswordReset, OauthLoginHelp } from '@tinyops/email';
import { createElement } from 'react';

// IMPORTANT: The `processReset()` function is fire-and-forget (line 114: called without await
// for timing attack mitigation). The try/catch inside processReset() MUST be preserved.
// The @tinyops/email `sendEmail` throws on error, so the existing catch block will handle it.

// Replace lines 71-77 (OAuth email — INSIDE the existing try/catch) with:
const loginUrl = `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/login`;
await sendEmail({
  to: email,
  subject: 'Sign in to TinyOps',
  react: createElement(OauthLoginHelp, {
    provider: 'GitHub',
    loginUrl,
    appUrl: process.env.NEXTAUTH_URL || 'https://tinyops.cc',
  }),
});

// Replace lines 104-107 (password reset email — INSIDE the existing try/catch) with:
const resetUrl = `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/reset-password?token=${token}`;
await sendEmail({
  to: email,
  subject: 'Reset your TinyOps password',
  react: createElement(PasswordReset, {
    resetUrl,
    expiresIn: '1 hour',
  }),
});

// Delete lines 119-141 (private sendEmail function) entirely.
// Keep the existing try/catch at line 46/109 — it catches errors from sendEmail() and logs them.
// Keep the fire-and-forget pattern at line 114: `processReset();` (no await) for timing attack mitigation.
```

**Required**: Add `@tinyops/email` to `apps/web/package.json` dependencies (it is NOT currently listed — only `@tinyops/db` and `@tinyops/shared` are present):

**File**: `apps/web/package.json`
```json
// Add to "dependencies" section:
"@tinyops/email": "workspace:*",
```

Then run `pnpm install` to link the workspace package.

**Env var note**: The web app currently uses `process.env.EMAIL_API_KEY` (line 120 of forgot-password route). The `@tinyops/email` client reads `RESEND_API_KEY ?? EMAIL_API_KEY` (client.ts:9), so the existing `EMAIL_API_KEY` env var will be found via fallback. No env var changes needed, but verify `apps/web/.env.local` has `EMAIL_API_KEY` set.

#### 5.2 Refactor Rule Execution Email Provider
**File**: `apps/api/src/modules/integrations/providers/email.provider.ts`

**Current state (lines 33-43):** Sends plain text via raw HTTP POST to Resend.

Replace the `executeAction` method to use the email package:

```tsx
import { sendEmail } from '@tinyops/email';
import { RuleExecution } from '@tinyops/email';
import { createElement } from 'react';

// Replace lines 33-43 with:
try {
  await sendEmail({
    to: params.to as string,
    subject: params.subject as string,
    react: createElement(RuleExecution, {
      ruleName: (params.ruleName as string) || (params.subject as string),
      body: params.body as string,
      firedAt: new Date().toLocaleString('en-US', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
      repoName: params.repoName as string | undefined,
      executionUrl: params.executionUrl as string | undefined,
      orgName: (params.orgName as string) || 'Your team',  // Fallback prevents "undefined" in template
      appUrl: process.env.FRONTEND_URL || 'https://tinyops.cc',
    }),
  });
  return { success: true, data: { sent: true, to: params.to } };
} catch (error) {
  return { success: false, error: `Email send failed: ${(error as Error).message}` };
}
```

**Note**: The email provider action params interface needs updating to accept additional fields (`ruleName`, `repoName`, `executionUrl`, `orgName`). Update the `actions` array (lines 10-14) to include these optional params.

#### 5.2b Wire Frequency URL Construction in Notification Service
**File**: `apps/api/src/modules/notifications/notifications.service.ts`

The Layout component's `frequencyOptions` prop requires pre-built URLs. These must be constructed when sending emails. In the email sending code (around line 160-176 where `unsubscribeUrl` is built), add frequency URL construction:

```tsx
// After building unsubscribeUrl (around line 166):
const apiBaseUrl = process.env.API_URL || 'https://api.tinyops.cc';
const frequencyOptions = unsubscribeToken && category ? {
  current: effectivePreference.emailFrequency as 'immediate' | 'daily_digest',
  immediateUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/${category}/frequency/immediate`,
  digestUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/${category}/frequency/daily_digest`,
  disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubscribeToken}/category/${category}`,
} : null;

// Pass frequencyOptions to the template data so templates can forward it to Layout
```

**Important**: This requires templates to accept and pass `frequencyOptions` to Layout. For Phase 1 implementation, make `frequencyOptions` available through template props. Only wire it into templates that have digest/alert categories (PR Health, Daily Digest, Rule Alerts, etc.), not billing or auth emails.

#### 5.2c Refactor PR Health Digest Service
**File**: `apps/api/src/modules/pr-health/pr-health-digest.service.ts`

**Current state (lines 111-115):** Sends plain text via `emailProvider.executeAction({}, 'send', { to, subject, body })`. The `PrHealthDigest` template exists at `packages/email/src/templates/pr-health-digest.tsx` with full MetricRow, AlertBox, and repo list rendering — but is completely unused.

Replace the plain-text email send with the branded template:

```tsx
import { sendEmail } from '@tinyops/email';
import { PrHealthDigest } from '@tinyops/email';
import { createElement } from 'react';

// Replace lines 111-115 with:
await sendEmail({
  to: owner.email,
  subject,
  react: createElement(PrHealthDigest, {
    firstName: owner.name?.split(' ')[0] || 'there',
    date: new Date().toLocaleDateString('en-US', { dateStyle: 'long' }),
    healthScore,
    mergedCount,
    issueCount: issues.length,
    issues: issues.slice(0, 5).map(i => ({
      title: i.title,
      detail: i.detail,
      url: i.url,
    })),
    repos: topRepos.map(r => ({
      name: r.name,
      healthPercent: r.healthPercent,
      prCount: r.prCount,
    })),
    appUrl: process.env.FRONTEND_URL || 'https://tinyops.cc',
  }),
});
```

**Note**: The PR Health digest service constructs the email body as a string array joined with newlines (lines 72-109). The `PrHealthDigest` template already handles the data presentation (MetricRow for scores, AlertBox for issues, repo list). The service just needs to pass the raw data instead of formatting it as plain text.

**Dependency**: `@tinyops/email` is already a dependency of `apps/api/package.json` (verified).

#### 5.3 Add Frequency Change Endpoint
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`

Add `DEFAULT_PREFERENCES` to the import from `./constants` (line 13 already imports `MANDATORY_CATEGORIES`). Also add `Res` to the NestJS imports (line 1) and import `Response` from `express`.

**Pre-existing security note**: The entire `UnsubscribeController` has no rate limiting (`@Throttle()`, guards, or middleware). The new frequency endpoint inherits this gap. This is tracked as a separate issue — not addressed in this plan. The risk is mitigated by: (1) tokens are 64-char hex (brute-force infeasible), (2) endpoints are idempotent (repeated calls have no additional effect).

Add a new endpoint after line 87 (resubscribeToCategory):

```tsx
// IMPORTANT: Use @Get, not @Post — email footer <a href> links trigger HTTP GET requests.
// The existing unsubscribe endpoints use @Post because they're called from frontend JS.
// This endpoint is unique: it's called directly from <a> tags in email footers.
@Get(':token/category/:category/frequency/:frequency')
async changeFrequency(
  @Param('token') token: string,
  @Param('category') category: string,
  @Param('frequency') frequency: string,
  @Res() res: Response,
) {
  if (!['immediate', 'daily_digest'].includes(frequency)) {
    const frontendUrl = process.env.FRONTEND_URL || 'https://tinyops.cc';
    return res.redirect(`${frontendUrl}/unsubscribe/${token}?error=invalid_frequency`);
  }

  // Validate category exists — prevent creating preference rows for non-existent categories
  if (!(category in DEFAULT_PREFERENCES)) {
    const frontendUrl = process.env.FRONTEND_URL || 'https://tinyops.cc';
    return res.redirect(`${frontendUrl}/unsubscribe/${token}?error=unknown_category`);
  }

  const resolved = await this.resolveToken(token);

  if (MANDATORY_CATEGORIES.includes(category)) {
    const frontendUrl = process.env.FRONTEND_URL || 'https://tinyops.cc';
    return res.redirect(`${frontendUrl}/unsubscribe/${token}?error=mandatory`);
  }

  await this.notificationsService.updatePreference(
    resolved.userId,
    resolved.orgId,
    category,
    { emailFrequency: frequency },
  );

  // Redirect to unsubscribe page with success feedback
  const frontendUrl = process.env.FRONTEND_URL || 'https://tinyops.cc';
  return res.redirect(`${frontendUrl}/unsubscribe/${token}?updated=${category}`);
}
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter web typecheck` passes (auth route uses email package)
- [ ] `pnpm --filter api typecheck` passes (email provider + unsubscribe controller)
- [ ] `pnpm --filter @tinyops/email build` succeeds

#### Manual Verification
- [ ] Password reset sends branded HTML email (not plain text)
- [ ] OAuth login help sends branded HTML email with GitHub CTA
- [ ] Rule execution emails include TinyOps branding, DataCard metadata, and viral footer
- [ ] Frequency change endpoint works: `GET /api/unsubscribe/:token/category/pr_health/frequency/daily_digest` (redirects to unsubscribe page)

---

## Phase 6: Plain-Text Fallback + Final Polish

### Overview
Add plain-text rendering alongside HTML for accessibility, and verify the dev server works.

### Implementation

#### 6.1 Plain-Text Fallback
**File**: `packages/email/src/client.ts`

**Current state (line 46):** Only generates HTML.

Update the `sendEmail` function:

```tsx
// Replace line 46:
const html = await render(react);

// With (both calls return Promise<string>, both need await):
const html = await render(react);
const plainText = await render(react, { plainText: true });
// Note: @react-email/render v1.0.4 supports { plainText: true } option.
// Verify by checking node_modules/@react-email/render types if unsure.
```

Update the Resend `send()` call (line 57-63) to include both:
```tsx
const { data, error } = await resend.emails.send({
  from,
  to,
  subject,
  html,
  text: plainText,  // ADD THIS
  headers: Object.keys(headers).length > 0 ? headers : undefined,
});
```

Do the same in `sendTemplateEmail` if it doesn't already go through `sendEmail` (it does — line 88 calls `sendEmail`, so this change cascades automatically).

#### 6.2 Verify Dev Server
The dev server is already configured in `packages/email/package.json`:
```json
"dev": "email dev -p 3002 --dir src/templates"
```

Run `pnpm --filter @tinyops/email dev` and verify:
- All 19 templates render (16 existing + 3 new)
- Templates show PreviewProps sample data
- Dark theme renders correctly
- Light mode fallback works (toggle in dev server if available)
- New components (ProgressBar, StepList) render correctly in the templates that use them

#### 6.3 Logo Alt Text
**File**: `packages/email/src/components/logo.tsx`

The EmailLogo SVG Img (line 56-66) has `alt=""`. Update to `alt="TinyOps"` for screen reader accessibility:

```tsx
// Line 60: Change alt="" to alt="TinyOps"
alt="TinyOps"
```

The outer `<span>` already has `aria-label="TinyOps"` (line 26), but the SVG image itself should also have meaningful alt text.

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email typecheck` passes
- [ ] `pnpm --filter @tinyops/email build` succeeds
- [ ] All packages typecheck: `pnpm typecheck` (or per-package)

#### Manual Verification
- [ ] Dev server renders all 19 templates at localhost:3002
- [ ] Send a test email — verify both HTML and plain-text versions arrive
- [ ] Plain-text version is readable (not garbled HTML)
- [ ] Logo SVG has alt="TinyOps" in rendered HTML

---

## Phase 7: Tests

### Overview
Add snapshot tests for all email templates and unit tests for new components.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests

**File**: `packages/email/src/__tests__/components.test.tsx` (NEW)

- `ProgressBar`: Renders with correct percentage, auto-colors at thresholds (69/70/89/90), respects color override, clamps 0-100
- `StepList`: Renders numbered steps with accent colors, last step has extra bottom margin
- `AlertBox`: No `borderLeft` in rendered output, has `borderRadius: 8px`, shows severity icon
- `CtaButton`: Default hides URL preview, `showUrl={true}` shows it
- `StatusIndicator`: Shows ✓/⚠/✕/ℹ icons per status

#### Snapshot Tests

**File**: `packages/email/src/__tests__/templates.test.tsx` (NEW)

For each of the 19 templates:
1. Render with `PreviewProps` using `@react-email/render`
2. Snapshot the HTML output
3. Verify no `undefined` appears in the rendered HTML
4. Verify `borderLeft` pattern does NOT appear in any rendered AlertBox

```tsx
import { render } from '@react-email/render';
import { templates } from '../index';

describe.each(Object.entries(templates))('Template: %s', (name, entry) => {
  const component = entry.component;
  const props = (component as any).PreviewProps;

  it('renders without undefined values', async () => {
    const html = await render(createElement(component, props));
    expect(html).not.toContain('undefined');
  });

  it('does not use borderLeft pattern', async () => {
    const html = await render(createElement(component, props));
    expect(html).not.toMatch(/border-left:\s*3px/);
  });

  it('matches snapshot', async () => {
    const html = await render(createElement(component, props));
    expect(html).toMatchSnapshot();
  });
});
```

#### Integration Tests

- Verify `sendEmail` generates both `html` and `text` fields
- Verify `sendTemplateEmail` resolves templates by ID correctly
- Verify new templates are registered in the `templates` registry

### Success Criteria

#### Automated Verification
- [ ] All component unit tests pass
- [ ] All 19 template snapshot tests pass
- [ ] No `undefined` in any rendered template
- [ ] No `borderLeft: 3px` in any rendered template
- [ ] `pnpm --filter @tinyops/email test` passes (add test script to package.json if needed)

#### Manual Verification
- [ ] Snapshot files are committed and reviewable in PR

---

## Testing Strategy

Tests are integrated into Phase 7 but follow TDD principles:
- Component tests should be written as each component is modified (Phases 1-2)
- Template snapshot tests should be updated as templates are modified (Phases 3-4)
- Integration tests verify the email client changes (Phase 6)

Test runner: Add to `packages/email/package.json`:
```json
"test": "vitest run",
"test:watch": "vitest"
```

Dependencies to add to devDependencies:
```json
"vitest": "^3.0.0",
"@vitejs/plugin-react": "^4.0.0"
```

Create `packages/email/vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['src/__tests__/**/*.test.tsx'],
  },
});
```

Add this to New Files table below.

## Performance Considerations

- Plain-text rendering adds ~1-2ms per email (negligible vs network time)
- ProgressBar uses HTML table (not CSS grid/flexbox) — works in all email clients including Outlook
- No additional external requests — all rendering is local
- Email queue already has rate limiting (8/sec) and concurrency (3 workers) — no changes needed

## Migration Notes

- No database migrations required
- No breaking changes to existing email sending API
- CtaButton `showUrl` prop defaults to `false` — all existing templates automatically stop showing URLs
- AlertBox redesign is purely visual — no prop changes needed in templates
- Auth emails will switch from plain text to HTML — one-way improvement, no rollback needed

## File Change Summary

### New Files (8)
| File | Purpose |
|------|---------|
| `packages/email/src/components/progress-bar.tsx` | ProgressBar component |
| `packages/email/src/components/step-list.tsx` | StepList component |
| `packages/email/src/templates/password-reset.tsx` | Password reset template |
| `packages/email/src/templates/oauth-login-help.tsx` | OAuth login help template |
| `packages/email/src/templates/rule-execution.tsx` | Rule execution wrapper template |
| `packages/email/src/__tests__/components.test.tsx` | Component unit tests |
| `packages/email/src/__tests__/templates.test.tsx` | Template snapshot tests |
| `packages/email/vitest.config.ts` | Vitest config with React JSX transform |

### Modified Files (22)
| File | Changes |
|------|---------|
| `packages/email/src/components/alert-box.tsx` | Remove border-left, add severity icon, full border-radius |
| `packages/email/src/components/cta-button.tsx` | Add `showUrl` prop, default hide URL preview |
| `packages/email/src/components/status-indicator.tsx` | Replace dot with status-specific icons |
| `packages/email/src/components/layout.tsx` | Add `frequencyOptions` prop with inline frequency controls |
| `packages/email/src/components/styles.ts` | Update hr borderTop to subtler color |
| `packages/email/src/components/logo.tsx` | Add alt="TinyOps" to SVG image |
| `packages/email/src/index.ts` | Register 3 new templates + 2 new components |
| `packages/email/src/client.ts` | Add plain-text fallback rendering |
| `packages/email/package.json` | Add vitest + test scripts |
| `packages/email/src/templates/welcome.tsx` | Use StepList component |
| `packages/email/src/templates/payment-failed.tsx` | Add ProgressBar for attempt count |
| `packages/email/src/templates/plan-change.tsx` | DataCard feature comparison with ✓/✕ |
| `packages/email/src/templates/usage-limit.tsx` | Add ProgressBar visualization |
| `packages/email/src/templates/cost-guard-alert.tsx` | Add ProgressBar for budget |
| `packages/email/src/templates/pr-health-digest.tsx` | DataCard per repo, add Section import |
| `packages/email/src/templates/daily-digest.tsx` | Badge-pill section headers |
| `apps/web/src/app/api/auth/forgot-password/route.ts` | Use @tinyops/email templates instead of raw fetch |
| `apps/web/package.json` | Add `@tinyops/email` workspace dependency |
| `apps/api/src/modules/integrations/providers/email.provider.ts` | Use RuleExecution template |
| `apps/api/src/modules/notifications/unsubscribe.controller.ts` | Add frequency change + redirect endpoint |
| `apps/api/src/modules/notifications/notifications.service.ts` | Wire frequency URL construction for email templates |
| `apps/api/src/modules/notifications/constants.ts` | Import DEFAULT_PREFERENCES in unsubscribe controller |
| `apps/api/src/modules/pr-health/pr-health-digest.service.ts` | Use PrHealthDigest template instead of plain text |

## References

## Pre-Existing Issues Discovered During Audit

These are NOT introduced by this plan — they exist in the current codebase. Tracked separately:

1. **Unsubscribe endpoints have no rate limiting** (`unsubscribe.controller.ts:15-113`) — No `@Throttle()` or guards. Combined with non-expiring tokens, creates brute-force risk. Mitigated by 64-char hex tokens being infeasible to guess.
2. **PR Health digest bypasses template system** (`pr-health-digest.service.ts:111-115`) — Sends plain text via email provider. **Addressed in this plan as Phase 5.2c.**
3. **NotificationsService swallows per-recipient errors** (`notifications.service.ts:89-94`) — If all recipients fail, method returns without error. Out of scope for #179.
4. **9 of 16 templates not wired to sending code** — Tracked in #190. This plan redesigns them visually but doesn't wire them.

## References

- Issue: [#179 — Redesign email templates](https://github.com/Okekejr/tinyops/issues/179)
- Business review: `.context/reviews/issue-179-business-review.md`
- UX review: `.context/reviews/issue-179-ux-review.md`
- Consumer review: `.context/reviews/issue-179-consumer-review.md`
- Design inspiration: `docs/inspiration/issue-179-emails/` (8 reference images)
- Existing email design system: `packages/email/src/components/styles.ts`
- Notification preferences: `apps/api/src/modules/notifications/constants.ts`
- Unsubscribe system: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
