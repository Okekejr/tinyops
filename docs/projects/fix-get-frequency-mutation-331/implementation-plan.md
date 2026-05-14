## AI Context Summary

- **Purpose**: Fix HTTP semantics violation where GET endpoint mutates notification frequency preferences, preventing silent preference changes by email client prefetchers
- **Use When**: Implementing the fix for issue #331
- **Key Components**: UnsubscribeController, NotificationsService, new confirmation page route, preference-change-confirmation email template
- **Critical Dependencies**: Existing unsubscribe token system, rate limiting guard, email queue service, React Email templates
- **Common Patterns**: Token-based auth, POST for mutations, stateless confirmation pages, React Email templates
- **Related Files**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`, `apps/web/src/app/unsubscribe/[token]/page.tsx`, `packages/email/src/templates/preference-change-alert.tsx`

# Fix GET Frequency Mutation (Issue #331) — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in all phases (Phase 1: backend unit/integration, Phase 2: frontend component, Phase 3: email template, Phase 4: edge case tests)

## Overview

The `changeFrequency` endpoint at `unsubscribe.controller.ts:128` uses `@Get` to mutate email frequency preferences. Email client link prefetchers (Outlook, Gmail) can trigger these GET requests automatically, silently changing user preferences. The fix converts this to a two-step flow: GET renders a confirmation page (safe for prefetch), POST performs the mutation.

## Current State Analysis

### Key Discoveries:

- **Problematic endpoint** (`unsubscribe.controller.ts:128`): `@Get(':token/category/:category/frequency/:frequency')` directly calls `updatePreference()` and redirects
- **URLs embedded in emails** (`notifications.service.ts:261-264`): `immediateUrl` and `digestUrl` point directly to the GET mutation endpoint
- **Existing confirmation infrastructure**: The `preference-change-alert` email template already exists but only fires *after* changes — it doesn't prevent unauthorized changes
- **Frontend already handles redirect params** (`unsubscribe/[token]/page.tsx:55-67`): Shows toasts for `?updated=` and `?error=` query params
- **Category labels already mapped** in three places: unsubscribe page (line 18-30), notifications-tab (lines 27-39), constants.ts (lines 9-15)
- **Rate limiting already exists**: 20 requests/60s per IP+token via `UnsubscribeThrottleGuard`
- **7-day undo window** already tracked in notifications-tab.tsx (line 681)

### Constraints:

- No schema/migration changes needed
- Must remain stateless (token-based, no session required)
- Must work in Gmail/Outlook in-app browsers
- Keep existing rate limiting, audit trail, and undo window intact
- Email frequency URLs in existing sent emails will still hit the old GET path — must handle gracefully

## What We're NOT Doing

- Not redesigning the full notification preference management page
- Not adding login-based preference management to this flow
- Not changing the existing POST endpoints (subscribe/unsubscribe/enable)
- Not modifying token expiry or generation logic
- Not adding new database tables or columns
- Not redesigning the `preference-change-alert` email template layout (only adding an `undoUrl` prop to the existing template)

## Implementation Approach

Convert the GET endpoint to serve confirmation data (JSON), add a new POST endpoint for the actual mutation, and create a new frontend confirmation page that bridges them. Email links will now point to the frontend confirmation page instead of the API directly.

**Flow change:**
```
BEFORE: Email link → GET /api/... (mutates) → redirect to frontend
AFTER:  Email link → Frontend /unsubscribe/[token]/confirm?... → user clicks confirm → POST /api/... → success state
```

---

## Phase 1: Backend — New Confirmation Endpoint + POST Mutation

### Overview
Replace the mutating GET with a safe GET that returns confirmation data and a new POST that performs the mutation.

### Implementation:

#### 1. New GET endpoint (returns confirmation data)
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Replace `@Get(':token/category/:category/frequency/:frequency')` — instead of mutating, return JSON with current preference state for the confirmation page to display.

```typescript
@Get(':token/category/:category/frequency/:frequency')
async getFrequencyConfirmation(
  @Param('token') token: string,
  @Param('category') category: string,
  @Param('frequency') frequency: string,
  @Req() req: Request,
  @Res() res: Response,
) {
  // Content negotiation: browser requests (old email links) redirect to confirmation page
  // NOTE: Using @Res() (without passthrough) because this handler manually controls the
  // response in both branches. With passthrough: true, NestJS would try to double-send.
  const acceptsHtml = req.headers['accept']?.includes('text/html');
  if (acceptsHtml) {
    const frontendUrl = appConfig.frontendUrl;
    res.redirect(
      302,
      `${frontendUrl}/unsubscribe/${token}/confirm?category=${category}&frequency=${frequency}`,
    );
    return;
  }

  // JSON path: serves data for the frontend confirmation page's fetch call
  if (!VALID_FREQUENCIES.includes(frequency as ValidFrequency)) {
    res.status(400).json({ statusCode: 400, message: 'invalid_frequency', error: 'Bad Request' });
    return;
  }

  if (!(category in DEFAULT_PREFERENCES)) {
    res.status(400).json({ statusCode: 400, message: 'unknown_category', error: 'Bad Request' });
    return;
  }

  let resolved;
  try {
    resolved = await this.resolveToken(token);
  } catch {
    res.status(404).json({ statusCode: 404, message: 'Invalid or expired unsubscribe token' });
    return;
  }

  if (MANDATORY_CATEGORIES.includes(category)) {
    res.status(400).json({ statusCode: 400, message: 'mandatory', error: 'Bad Request' });
    return;
  }

  const effectivePref = await this.notificationsService.getEffectivePreference(
    resolved.userId,
    resolved.orgId,
    category,
  );

  const currentFrequency = effectivePref.emailFrequency;

  res.status(200).json({
    category,
    currentFrequency,
    targetFrequency: frequency,
    alreadyAtTarget: currentFrequency === frequency,
    categoryLabel: CATEGORY_LABELS[category] ?? category.replace(/_/g, ' '),
  });
}
```

**Why `@Res()` without `passthrough`:** The current codebase uses `@Res() res` (line 133) for this endpoint. When using `@Res()`, NestJS delegates full response control to you — you must call `res.json()` or `res.redirect()` manually. Using `@Res({ passthrough: true })` would cause "headers already sent" errors because NestJS would attempt to serialize a return value after `res.redirect()` already sent headers. This matches the existing pattern in the codebase (`resend-webhook.controller.ts:18`, `webhook.controller.ts:27`).

**Note on content negotiation:** This single implementation handles both backward compatibility (old email links in browsers get redirected via 302) and the new frontend flow (fetch with `Accept: application/json` gets JSON). Prefetchers that send `Accept: */*` or no Accept header get JSON (safe, no mutation).

#### 2. New POST endpoint (performs the mutation)
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: Add a POST route that performs the mutation. **Enhancement over old behavior**: The original GET endpoint did NOT call `queuePreferenceChangeAlert` for frequency changes (it only fired for unsubscribe actions). The new POST endpoint adds this alert as a trust/security improvement — users now receive confirmation that their frequency preference was changed, consistent with how unsubscribe actions already work.

```typescript
@Post(':token/category/:category/frequency/:frequency')
async confirmFrequencyChange(
  @Param('token') token: string,
  @Param('category') category: string,
  @Param('frequency') frequency: string,
) {
  if (!VALID_FREQUENCIES.includes(frequency as ValidFrequency)) {
    throw new BadRequestException('invalid_frequency');
  }

  if (!(category in DEFAULT_PREFERENCES)) {
    throw new BadRequestException('unknown_category');
  }

  const resolved = await this.resolveToken(token);

  if (MANDATORY_CATEGORIES.includes(category)) {
    throw new BadRequestException('mandatory');
  }

  // Idempotency: check current state before mutating
  // Uses existing getEffectivePreference (returns DEFAULT_PREFERENCES fallback if no override exists)
  const currentPref = await this.notificationsService.getEffectivePreference(
    resolved.userId,
    resolved.orgId,
    category,
  );
  const previousFrequency = currentPref.emailFrequency;

  if (previousFrequency === frequency) {
    return {
      success: true,
      category,
      frequency,
      categoryLabel: CATEGORY_LABELS[category] ?? category.replace(/_/g, ' '),
      alreadyAtTarget: true,
      undoAvailable: false,
    };
  }

  await this.notificationsService.updatePreference(
    resolved.userId,
    resolved.orgId,
    category,
    { emailFrequency: frequency },
    { source: NOTIFICATION_UPDATE_SOURCES.UNSUBSCRIBE_TOKEN, actorId: resolved.userId },
  );

  await this.queuePreferenceChangeAlert(resolved.userId, resolved.orgId, [category], {
    token,
    previousFrequency,
  });

  return {
    success: true,
    category,
    frequency,
    previousFrequency,
    categoryLabel: CATEGORY_LABELS[category] ?? category.replace(/_/g, ' '),
    alreadyAtTarget: false,
    undoAvailable: true,
    undoExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  };
}
```

#### 3. Reuse existing `getEffectivePreference` method
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: No new method needed. The existing `getEffectivePreference(userId, orgId, category)` at line 279 already returns `{ emailEnabled, emailFrequency }` with correct fallback to `DEFAULT_PREFERENCES`. Both the GET and POST handlers use this directly.

#### 4. Update email URL generation
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Change `frequencyOptions` URLs from API endpoints to frontend confirmation page URLs (lines 261-264).

```typescript
frequencyOptions = {
  current: prefs.emailFrequency as 'immediate' | 'daily_digest',
  immediateUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}/confirm?category=${category}&frequency=immediate`,
  digestUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}/confirm?category=${category}&frequency=daily_digest`,
  disableUrl: `${apiBaseUrl}/api/unsubscribe/${unsubToken}/category/${category}`,
};
```

Note: `disableUrl` remains as POST to the API since the existing unsubscribe page already handles that flow correctly.

#### 5. Export CATEGORY_LABELS from constants
**File**: `apps/api/src/modules/notifications/constants.ts`
**Changes**: The existing `CATEGORY_LABELS` object (lines 9-15) only has 5 digest categories. Extend it to cover all categories for the confirmation response.

```typescript
export const VALID_FREQUENCIES = ['immediate', 'daily_digest'] as const;
export type ValidFrequency = (typeof VALID_FREQUENCIES)[number];
// NOTE: Also remove the local `const VALID_FREQUENCIES` declaration at
// notifications.service.ts:335 inside updatePreference() and import from here instead.

export const CATEGORY_LABELS: Record<string, string> = {
  security: 'Security alerts',
  billing: 'Payment issues',
  approvals: 'Approval requests',
  pr_health: 'PR Health',
  rule_alerts: 'Rule Alerts',
  cost_guard: 'Cost Guard',
  deploy_safety: 'Deploy Safety',
  integration_issues: 'Integration Issues',
  policy_violations: 'Policy Violations',
  team_updates: 'Team Updates',
  system_alerts: 'System Alerts',
  ownership_transfer: 'Ownership Transfer',
  product_updates: 'Product Updates',
};
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- `getFrequencyConfirmation`: returns 200 JSON with category, currentFrequency, targetFrequency, alreadyAtTarget flag
- `getFrequencyConfirmation`: returns 400 JSON for invalid frequency
- `getFrequencyConfirmation`: returns 400 JSON for unknown category
- `getFrequencyConfirmation`: returns 400 JSON for mandatory categories
- `getFrequencyConfirmation`: returns 404 JSON for expired/invalid token
- `getFrequencyConfirmation`: redirects 302 when Accept includes text/html
- `confirmFrequencyChange`: calls updatePreference with correct params
- `confirmFrequencyChange`: calls queuePreferenceChangeAlert with token and previousFrequency in options
- `confirmFrequencyChange`: returns success response with undo metadata
- `confirmFrequencyChange`: validates frequency and category params
- `confirmFrequencyChange`: returns alreadyAtTarget without mutation when frequency matches current

#### Integration Tests:
- GET `/api/unsubscribe/:token/category/:category/frequency/:frequency` returns JSON (not redirect), does NOT mutate DB
- POST `/api/unsubscribe/:token/category/:category/frequency/:frequency` mutates DB, returns success JSON
- Rate limiting applies to both GET and POST confirmation endpoints
- Expired token returns appropriate error on both endpoints

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes with new unit tests
- [ ] `pnpm --filter @tinyops/api lint` passes
- [ ] TypeScript compiles without errors
- [ ] GET endpoint returns JSON, POST endpoint performs mutation (verified by integration test)

#### Manual Verification:
- [ ] Hitting GET endpoint via `curl` (no Accept header) returns JSON (no mutation in DB)
- [ ] Hitting GET endpoint in browser (Accept: text/html) redirects to confirmation page
- [ ] Calling POST via curl with valid token actually updates the preference

---

## Phase 2: Frontend — Confirmation Page

### Overview
Create a new route at `/unsubscribe/[token]/confirm` that renders the confirmation UI. This page fetches confirmation data from the GET endpoint and submits to the POST endpoint on user action.

### Implementation:

#### 1. Create confirmation page
**File**: `apps/web/src/app/unsubscribe/[token]/confirm/page.tsx`
**Changes**: New file — the confirmation page with all states.

**Page states:**
1. **Loading** — Skeleton matching the confirmation card layout: logo placeholder (48x48 rounded), heading line (h-5 w-3/4), context card placeholder (h-32 rounded-lg), button placeholder (h-11 w-full rounded-md). Uses `animate-pulse` with `bg-zinc-200 dark:bg-zinc-800` fills.
2. **Confirm** — Shows category, current→new frequency, confirm button
3. **Already at target** — Informational, no action needed
4. **Success** — Checkmark animation, plain-language result, undo link
5. **Error: missing params** — If `category` or `frequency` query params are absent, show "Invalid link. Manage your preferences directly." + link to `/unsubscribe/{token}`
6. **Error: expired token** — Message + login CTA
7. **Error: invalid params** — Message + link to manage preferences
8. **Error: rate limited** — Message + countdown timer
9. **Error: network** — Retry button

**Param validation (before fetch):**
```typescript
if (!category || !frequency) {
  setState('error');
  setErrorType('missing_params');
  return;
}
```

**Component structure:**
```tsx
'use client';

import { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Logo } from '@/components/brand/logo';
import { env } from '@/env';

// States: 'loading' | 'confirm' | 'already_at_target' | 'success' | 'error'

function ConfirmFrequencyPageInner() {
  const { token } = useParams<{ token: string }>();
  const searchParams = useSearchParams();
  const category = searchParams.get('category');
  const frequency = searchParams.get('frequency');

  // 1. Validate query params (category, frequency) — show error if missing
  // 2. On mount: GET /api/unsubscribe/:token/category/:category/frequency/:frequency
  //    with headers: { 'Accept': 'application/json' } to prevent redirect
  // 3. Display confirmation card based on response
  // 4. On confirm click: POST same URL
  //    with headers: { 'Content-Type': 'application/json' }
  // 5. Show success/error state

  // All fetch calls must include Accept: application/json explicitly
  // to ensure the backend returns JSON, not a redirect (content negotiation)

  // Button debounce: disable immediately on click to prevent double-submission
  const [submitting, setSubmitting] = useState(false);
  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    // POST request...
  };
}

// REQUIRED: Suspense boundary for useSearchParams (Next.js requirement)
// Matches pattern used in existing /unsubscribe/[token]/page.tsx (line 411)
export default function ConfirmFrequencyPage() {
  return (
    <Suspense fallback={/* loading skeleton */}>
      <ConfirmFrequencyPageInner />
    </Suspense>
  );
}
```

**Design specifications (from UX review):**
- Centered card layout, `max-w-md` (480px), `p-12` (48px padding)
- TinyOps Logo component at top
- Subtle gradient background: `bg-gradient-to-b from-zinc-50 to-white dark:from-zinc-950 dark:to-zinc-900` (matches existing unsubscribe page pattern)
- Card with `shadow-lg` and `rounded-xl`
- Primary CTA: full-width on mobile, 44px min height (touch target), `aria-describedby="change-description"` linking to the mini-preview text explaining what the change means
- Loading state on button click (spinner icon)
- Success: checkmark with scale-in animation (`animate-in zoom-in-50 duration-300`)
- Dark mode: `prefers-color-scheme` via Tailwind dark: classes
- State transitions: use `animate-in fade-in duration-200` when moving between states (loading→confirm, confirm→success, etc.). Card content cross-fades; outer card shell remains stable to avoid layout shift.
- Accessibility: `aria-live="polite"` region for status changes, focus management on state transitions

**Confirmation card content:**
```
[Logo]

Change notification frequency

┌─────────────────────────────┐
│ {categoryLabel}             │
│                             │
│ Current: {humanFrequency}   │
│ Change to: {humanTarget}    │
│                             │
│ "Instead of getting an      │
│  email for every {category} │
│  alert, you'll receive one  │
│  daily summary at 9:00 AM." │
└─────────────────────────────┘

[ Confirm Change ]

No thanks, keep current settings
  → navigates to /unsubscribe/{token} (full preference management page)
  → doubles as the "cancel" path since user can manage all prefs there

─────────────────────────────────
Manage all notification preferences
  → same destination: /unsubscribe/{token}
```

**Cancel behavior:** "No thanks, keep current settings" is the primary cancel action — styled as a text button directly below the CTA, serving the user who just wants to decline this specific change. "Manage all notification preferences" is a footer link (smaller, muted text) for the user who wants broader control. Both navigate to `/unsubscribe/{token}`. Having two links with the same destination is intentional: they serve different user intents (decline vs. explore) at different visual weights, reducing cognitive load for each persona.

**Browser back button:** After successful confirmation, use `router.replace` (not `push`) when transitioning to success state so the browser back button doesn't return to a stale "confirm" state. The URL remains the same — only component state changes. If user hits back from the confirm page itself, they return to wherever they came from (email client, another tab, etc.).

**Human-readable frequency descriptions:**
- `immediate` → "Instant (one email per event)"
- `daily_digest` → "Daily digest (summary at 9:00 AM)"

**Mini-preview copy logic:**
- Switching to `daily_digest`: "Instead of getting an email for every {label} event, you'll receive one daily summary at 9:00 AM."
- Switching to `immediate`: "Instead of a daily summary, you'll get an email immediately when {label} events occur."

#### 2. Error states

| State | Trigger | Display |
|-------|---------|---------|
| Expired token | GET returns 401/404 | "This link has expired. Log in to manage your notification preferences." + "Go to settings" button linking to `/login?redirect=/app/settings/notifications` (passes redirect param so user lands on notifications settings after auth) |
| Invalid category | GET returns 400, body `{ statusCode: 400, message: 'unknown_category' }` | "Something went wrong. This notification category doesn't exist." + "Manage preferences" link to `/unsubscribe/{token}` |
| Invalid frequency | GET returns 400, body `{ statusCode: 400, message: 'invalid_frequency' }` | "Invalid frequency option." + "Manage preferences" link |
| Mandatory category | GET returns 400, body `{ statusCode: 400, message: 'mandatory' }` | "This category is required for account security and cannot be changed." + "View preferences you can change" link to `/unsubscribe/{token}` |
| Already at target | GET returns `alreadyAtTarget: true` | "Your {label} notifications are already set to {frequency}. No change needed." + checkmark icon |
| Rate limited | POST returns 429 | "Too many changes. Try again in {seconds} seconds." + disabled button with countdown |
| Network error | Fetch fails | "Connection error. Please check your internet and try again." + "Retry" button |

**Error parsing:** NestJS `BadRequestException('message_string')` produces `{ statusCode: 400, message: 'message_string', error: 'Bad Request' }`. The frontend should parse `response.message` to determine the error type. For 401/404, check `response.status` before parsing body.

#### 3. Success state

```
[Checkmark animation]

Updated

Your {categoryLabel} notifications are now set to {frequency}.

[ Undo (available for 7 days) ]  →  POST /api/unsubscribe/:token/category/:category/frequency/:previousFrequency

Manage all notification preferences  →  /unsubscribe/{token}
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests (React Testing Library):
- Renders loading skeleton initially
- Fetches confirmation data on mount with correct URL
- Displays category label and frequency change details
- Shows "already at target" state when `alreadyAtTarget` is true
- Calls POST endpoint on confirm button click
- Shows loading spinner on button during POST
- Displays success state after successful POST
- Displays error messages for each error type (expired, invalid, mandatory, rate limited, network)
- Undo button triggers POST with previous frequency
- Cancel link is present and non-destructive

#### Integration Tests:
- Full flow: page load → confirm → success state
- Expired token flow: page load → error state with login link
- Rate limit flow: rapid confirms → 429 → countdown display

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] `pnpm --filter @tinyops/web build` succeeds (no type errors)
- [ ] Component tests pass

#### Manual Verification:
- [ ] Page renders correctly at `/unsubscribe/{valid-token}/confirm?category=pr_health&frequency=daily_digest`
- [ ] Confirmation card shows correct category and frequency info
- [ ] Clicking confirm changes preference in DB and shows success
- [ ] Clicking undo reverts the change
- [ ] Works in mobile viewport (375px)
- [ ] Works with dark mode enabled
- [ ] Focus lands on heading on page load (accessibility)
- [ ] Screen reader announces state changes

---

## Phase 3: Email URL Update & Confirmation Email Enhancement

### Overview
Update email templates to link to the new frontend confirmation page instead of the API directly. Enhance the preference-change-alert email to include an undo link.

### Implementation:

#### 1. Update frequency URLs in notification emails
**File**: `apps/api/src/modules/notifications/notifications.service.ts`
**Changes**: Lines 261-264 — change `immediateUrl` and `digestUrl` from API endpoints to frontend confirmation page.

```typescript
// Before:
immediateUrl: `${apiBaseUrl}/api/unsubscribe/${unsubToken}/category/${category}/frequency/immediate`,
digestUrl: `${apiBaseUrl}/api/unsubscribe/${unsubToken}/category/${category}/frequency/daily_digest`,

// After:
immediateUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}/confirm?category=${category}&frequency=immediate`,
digestUrl: `${appConfig.frontendUrl}/unsubscribe/${unsubToken}/confirm?category=${category}&frequency=daily_digest`,
```

#### 2. Add undo link to preference-change-alert email
**File**: `packages/email/src/templates/preference-change-alert.tsx`
**Changes**: Add undo URL prop and display in email body.

```typescript
export interface PreferenceChangeAlertProps {
  userName: string;
  categories: string[];
  timestamp: string;
  resetUrl: string;
  securityUrl: string;
  revokeUrl: string;
  undoUrl?: string | null;
  unsubscribeUrl?: string | null;
}
```

Add after the "If you made this change" text:
```tsx
{undoUrl && (
  <Text style={text.body}>
    Changed by mistake?{' '}
    <a href={undoUrl} style={{ color: '#6366f1' }}>
      Undo this change
    </a>{' '}
    (available for 7 days).
  </Text>
)}
```

#### 3. Pass undo URL from controller
**File**: `apps/api/src/modules/notifications/unsubscribe.controller.ts`
**Changes**: In `queuePreferenceChangeAlert`, compute and pass the undo URL.

The undo URL points back to the confirmation page with the *previous* frequency, so clicking undo goes through the same safe confirmation flow:
```typescript
const undoUrl = categories.length === 1
  ? `${frontendUrl}/unsubscribe/${token}/confirm?category=${categories[0]}&frequency=${previousFrequency}`
  : null;
```

This requires passing the token and previous frequency to `queuePreferenceChangeAlert`. Update the method signature and add `undoUrl` to the email data:
```typescript
private async queuePreferenceChangeAlert(
  userId: string,
  orgId: string,
  categories: string[],
  options?: { token?: string; previousFrequency?: string },
): Promise<void> {
  // ... existing suppression check and user lookup ...

  const undoUrl = options?.token && options?.previousFrequency && categories.length === 1
    ? `${frontendUrl}/unsubscribe/${options.token}/confirm?category=${categories[0]}&frequency=${options.previousFrequency}`
    : null;

  await this.emailQueueService.queueEmail({
    to: user.email,
    subject: 'Your notification preferences were changed',
    templateId: 'preference-change-alert',
    data: {
      userName: user.name ?? 'there',
      categories,
      timestamp: new Date().toISOString(),
      resetUrl: `${frontendUrl}/app/settings/notifications`,
      securityUrl: `${frontendUrl}/app/settings/account`,
      revokeUrl: `${frontendUrl}/app/settings/notifications?action=revoke`,
      undoUrl, // NEW: passed to template for undo link
    },
    notificationId: null,
  });
}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `frequencyOptions.immediateUrl` points to frontend `/confirm` path, not API
- `frequencyOptions.digestUrl` points to frontend `/confirm` path, not API
- `PreferenceChangeAlert` renders undo link when `undoUrl` provided
- `PreferenceChangeAlert` does not render undo link when `undoUrl` is null
- `queuePreferenceChangeAlert` passes `undoUrl` in email data when token/previousFrequency provided

### Success Criteria:

#### Automated Verification:
- [ ] Email template renders without errors (`pnpm --filter @tinyops/email build`)
- [ ] Unit tests for URL generation pass
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] Preview preference-change-alert email template with undo link visible
- [ ] Clicking undo link in email opens confirmation page with correct params

---

## Phase 4: Backward Compatibility & Edge Cases

### Overview
Handle emails that were already sent with old-format URLs (direct API GET links). Ensure graceful degradation.

### Implementation:

#### 1. Content negotiation for old email links (already in Phase 1)
The GET endpoint defined in Phase 1 already includes content negotiation via `Accept` header detection. Old email links (browser clicks with `Accept: text/html`) get a 302 redirect to the confirmation page. No additional code needed here — Phase 4 focuses on testing this behavior.

#### 2. Idempotent POST (already in Phase 1)
The POST endpoint defined in Phase 1 already includes the idempotency check (`previousFrequency === frequency` returns early without mutation). No additional code needed here — Phase 4 focuses on testing this behavior.

#### 3. Frontend button debounce (implemented in Phase 2)
The confirm button's debounce logic (disable on click, `submitting` state guard) is part of the Phase 2 page implementation. The backend idempotency check (Phase 1) is the safety net; the frontend disable is the UX layer. No additional Phase 4 code needed — Phase 4 only tests this behavior.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- GET with `Accept: text/html` header returns 302 redirect to frontend confirmation page
- GET with `Accept: application/json` header returns JSON data
- GET with `Accept: */*` header returns JSON (safe default for prefetchers)
- GET without Accept header returns JSON (safe default)
- POST when already at target returns `{ success: true, alreadyAtTarget: true }` without mutation or alert email
- POST idempotency: calling twice returns success both times without error
- Frontend: confirm button is disabled while submitting
- Frontend: double-click only triggers one POST request

#### Integration Tests:
- Simulate old email link click (browser user-agent + `Accept: text/html`) → 302 redirects to confirmation page
- Simulate prefetcher (`Accept: */*` or no Accept header) → returns JSON, no DB mutation
- Full backward-compat flow: old URL → redirect → confirm page → POST → success

### Success Criteria:

#### Automated Verification:
- [ ] All existing tests continue to pass (no regression)
- [ ] New edge case tests pass
- [ ] TypeScript compiles cleanly

#### Manual Verification:
- [ ] Pasting an old-format API URL in browser address bar redirects to confirmation page
- [ ] Email prefetchers do not cause any mutation (verify with DB query before/after)
- [ ] Double-clicking confirm button doesn't cause errors or duplicate alerts
- [ ] Rapidly clicking confirm only produces one preference change alert email

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

**Test file locations:**
- Backend unit tests: `apps/api/src/modules/notifications/__tests__/unsubscribe.controller.spec.ts`
- Backend integration tests: `apps/api/src/modules/notifications/__tests__/unsubscribe.integration.spec.ts`
- Frontend component tests: `apps/web/src/app/unsubscribe/[token]/confirm/__tests__/page.test.tsx`
- Email template tests: `packages/email/src/templates/__tests__/preference-change-alert.test.tsx`

## Performance Considerations

- **No new DB queries in hot path**: The GET confirmation endpoint reuses the existing `getEffectivePreference` method (one indexed `SELECT` on `(userId, orgId, category)`) — negligible cost, no new query patterns introduced.
- **No additional latency for email sending**: URL generation change is string interpolation only.
- **Frontend page is lightweight**: Single API call on mount, single POST on confirm. No polling, no websockets.
- **Existing rate limiting unchanged**: 20 requests/60s per IP+token applies to both GET and POST.
- **CORS already configured**: The API already allows cross-origin requests from `appConfig.frontendUrl`. No CORS changes needed since the unsubscribe page already makes cross-origin fetches to the same API base URL.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops in this change |
| QR-002: All queries must have limits | Yes | Reuses existing `getEffectivePreference` which uses `.limit(1)` (line 302 of notifications.service.ts) |
| QR-003: No raw parseInt | No | No parseInt usage — params are strings validated against allowlists |
| QR-004: JSONB typed access | No | No JSONB columns touched |
| QR-005: Rate limiting fail-closed | Yes | Existing `UnsubscribeThrottleGuard` with in-memory fallback applies to new POST endpoint (guard is class-level) |
| QR-006: Dedup respects TTL | Yes | Existing suppression service used for alert emails (1hr TTL) |
| QR-007: Token format validation | Yes | Token validated via `resolveToken()` which checks DB lookup + expiry |
| QR-008: Public endpoints rate limited | Yes | New POST endpoint is under same controller with `@UseGuards(UnsubscribeThrottleGuard)` at class level |
| QR-009: Fire-and-forget error logging | Yes | `queuePreferenceChangeAlert` already has error handling (it's fire-and-forget with suppression check) |
| QR-010: Loops/waits have timeouts | No | No loops or waits |
| QR-011: DB commits before side-effects | Yes | `updatePreference` commits first, then `queuePreferenceChangeAlert` fires (existing pattern preserved) |
| QR-012: No hardcoded string literals | Yes | Frequency values validated against `VALID_FREQUENCIES` constant; categories against `DEFAULT_PREFERENCES` keys; labels in `CATEGORY_LABELS` constant |
| QR-013: Centralized config | Yes | Uses `appConfig.frontendUrl` and `appConfig.apiUrl` — no `process.env` with fallbacks |
| QR-014: No conflated states | Yes | Page states are distinct: loading, confirm, already_at_target, success, error (each with sub-type) |
| QR-015: Bulk-load before loop | No | No loops |

## Migration Notes

- **No database migration needed** — no schema changes
- **Backward compatible with existing emails** — old GET URLs redirect to confirmation page via Accept header detection (Phase 4)
- **No breaking API changes** — GET endpoint still exists at same path, just returns data instead of mutating
- **Rollback plan** — If issues arise, revert the GET endpoint to its original mutating behavior (single file change). This re-introduces the bug but restores functionality.

## References

- Original ticket: GitHub Issue #331
- Problematic endpoint: `apps/api/src/modules/notifications/unsubscribe.controller.ts:128`
- URL generation: `apps/api/src/modules/notifications/notifications.service.ts:261-264`
- Frontend unsubscribe page: `apps/web/src/app/unsubscribe/[token]/page.tsx`
- Email template: `packages/email/src/templates/preference-change-alert.tsx`
- Rate limit guard: `apps/api/src/common/guards/unsubscribe-throttle.guard.ts`
- Constants: `apps/api/src/modules/notifications/constants.ts`
