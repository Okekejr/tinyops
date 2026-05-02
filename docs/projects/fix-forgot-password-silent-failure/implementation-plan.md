## AI Context Summary

- **Purpose**: Fix the fire-and-forget password reset bug and upgrade the entire forgot/reset password flow with proper error handling, resend capability, premium transitions, accessibility, and brand-compliant error patterns
- **Use When**: Implementing issue #212 fixes across backend API, frontend pages, and email templates
- **Key Components**: forgot-password API route, forgot-password page, reset-password page, login page, signup page, password-reset email template
- **Critical Dependencies**: framer-motion (installed), lucide-react (installed), @tinyops/email (PasswordReset template), @tinyops/db (passwordResetTokens schema), Button component with `loading` and `rightIcon` props
- **Common Patterns**: AnimatePresence transitions, background-tint error alerts, timing-padded async operations, `rightIcon` prop for Button loading states
- **Related Files**: `apps/web/src/app/api/auth/forgot-password/route.ts`, `apps/web/src/app/(auth)/forgot-password/page.tsx`, `apps/web/src/app/(auth)/reset-password/page.tsx`, `apps/web/src/app/(auth)/login/page.tsx`, `apps/web/src/app/(auth)/signup/page.tsx`, `packages/email/src/templates/password-reset.tsx`

# Fix Forgot Password Silent Failure — Implementation Plan

**Issue**: [#212](https://github.com/Okekejr/tinyops/issues/212) — Password reset fires without await, user sees success even if email never sends
**Branch**: `fix/issue-212-forgot-password-missing-await`

## Skills To Be Used

- **manage-tests**: Use in Phase 7 for unit/integration test specifications

## Overview

The forgot-password API endpoint calls `processReset()` without `await`, returning `{ success: true }` before the database write or email send completes. On Vercel's serverless runtime, the function can be garbage collected before the async work finishes. Users see "Check your email" but the email may never arrive, with no retry mechanism, no monitoring, and no recovery path.

This plan incorporates all findings from the Business Architect, UX Strategist, Consumer Advocate, and Validation reviews. It fixes the core bug, adds proper error handling, upgrades the UI with premium transitions and resend capability, fixes brand-violating error patterns across all auth pages (login, signup, reset-password), improves accessibility, and enhances the email template.

## Current State Analysis

### Key Discoveries

- **Fire-and-forget with no safety net**: `route.ts:124` calls `processReset()` without `await` and without `waitUntil()`. On Vercel cold starts, the function may terminate before the email sends. Zero `waitUntil` usage exists anywhere in the codebase.
- **Empty catch block on frontend**: `forgot-password/page.tsx:33` catches network errors silently and still shows the success screen. A network failure is indistinguishable from a successful submission.
- **Rate limit counts failed sends**: `route.ts:60-70` counts tokens written to DB (before email send) toward the per-email rate limit. If email sending fails, the user's rate limit budget is consumed with no email delivered.
- **Rate limit query includes used tokens**: The existing rate limit check does not filter by `used: false`, so invalidated tokens count against the limit.
- **No resend from success screen**: `forgot-password/page.tsx:41-59` shows a static success state. The only action is "Back to login." The 15s hint suggests wrong email or GitHub login but offers no resend button.
- **No email typo recovery**: Once the user submits, there is no way to correct a mistyped email from the success screen without navigating away and starting over.
- **border-l-4 error pattern**: Used on `login/page.tsx:176`, `reset-password/page.tsx:184`, and `signup/page.tsx:213`. Brand identity explicitly bans this as "AI-slop."
- **Button loading prop unused**: `forgot-password/page.tsx:84-87` uses text swap "Sending..." instead of the Button component's built-in `loading` prop with Loader2 spinner. The component hides `rightIcon` during loading but always renders `children` — icons must be passed via `rightIcon`, not as children.
- **No AnimatePresence**: `forgot-password/page.tsx` has no framer-motion imports. The form-to-success transition is a hard conditional swap.
- **Reset success has no auto-redirect**: `reset-password/page.tsx:70-79` shows static "Password updated" with manual "Sign in" button. Doesn't show which account was reset.
- **Email template lacks account email**: `password-reset.tsx` shows reset URL and expiry but not which account the reset is for. No mention of cross-device link opening.
- **No aria-live on success state**: Screen readers won't announce the transition from form to "Check your email."
- **Input height h-10 (40px)**: Below the 44px WCAG touch target minimum for mobile.
- **No `autocomplete="new-password"`**: Reset-password input doesn't hint to password managers.

## What We're NOT Doing

- Adding a background job queue (overkill at this stage; timing-padded await is sufficient)
- Auto-login after password reset (requires session creation in the reset endpoint; out of scope)
- Magic link auth as an alternative to password reset (separate feature)
- Adding Sentry or external error tracking (separate infrastructure concern)
- Migrating the in-memory IP rate limit map to Redis (noted as scaling concern, separate issue)
- Database schema changes (no new columns needed)
- Invalidating reset tokens on successful login (requires modifying the login API; tracked as a separate improvement)
- Sending a "password changed" confirmation email (separate security enhancement)
- Showing account email on reset-password success (requires API change to return email from token; tracked separately)
- Adding page title metadata to auth pages (cosmetic, tracked separately)

## Implementation Approach

Seven phases, ordered by dependency and priority:

1. **Backend fix** — Await processReset() with timing padding, structured logging, rate limit fix, robust token cleanup
2. **Error alert component** — Extract brand-compliant error pattern into a shared component, replace border-l-4 across ALL auth pages (login, signup, reset-password)
3. **Forgot-password page rewrite** — Network error handling, resend button, email typo recovery, rich success state, AnimatePresence, Button loading prop, accessibility
4. **Reset-password page upgrade** — Auto-redirect on success (cancellable), resend error handling, error pattern fix, accessibility, `autocomplete="new-password"`, copy standardization
5. **Login page fixes** — Error pattern, input heights, Button loading prop
6. **Email template enhancement** — Add account email and cross-device note to password-reset email
7. **Testing** — Unit and integration tests for backend and frontend changes

---

## Phase 1: Backend — Await with Timing Padding + Error Logging + Rate Limit Fix

### Overview
Fix the core bug by awaiting `processReset()` with an artificial minimum response delay for timing-attack mitigation. Replace `console.error` with structured logging. Fix rate limit counting to only count active (unused) tokens. Add robust token cleanup on email send failure.

### Implementation

#### 1. Rewrite forgot-password API route
**File**: `apps/web/src/app/api/auth/forgot-password/route.ts`
**Changes**: Await processReset with timing padding, structured error logging, filter rate limit by `used: false`, wrap token delete in resilient try/catch

```typescript
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createElement } from 'react';
import { getDb, users, passwordResetTokens } from '@tinyops/db';
import { sendEmail, PasswordReset, OauthLoginHelp } from '@tinyops/email';
import { eq, and, gte } from 'drizzle-orm';

const ipRequestMap = new Map<string, { count: number; resetAt: number }>();
const IP_RATE_LIMIT = 10;
const IP_WINDOW_MS = 3600000;
const EMAIL_RATE_LIMIT = 3;
const MAP_SIZE_LIMIT = 10000;
const MIN_RESPONSE_MS = 1500;

function checkIpRateLimit(ip: string): boolean {
  if (ipRequestMap.size > MAP_SIZE_LIMIT) {
    ipRequestMap.clear();
  }
  const now = Date.now();
  const entry = ipRequestMap.get(ip);
  if (!entry || now > entry.resetAt) {
    ipRequestMap.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
    return true;
  }
  if (entry.count >= IP_RATE_LIMIT) return false;
  entry.count++;
  return true;
}

export async function POST(request: NextRequest) {
  const startTime = Date.now();
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

  if (!checkIpRateLimit(ip)) {
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_RESPONSE_MS) {
      await new Promise((r) => setTimeout(r, MIN_RESPONSE_MS - elapsed));
    }
    // IP rate limit is safe to expose (doesn't reveal user existence)
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  let email: string;
  try {
    const body = await request.json();
    email = body.email?.toLowerCase()?.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ success: true });
    }
  } catch {
    return NextResponse.json({ success: true });
  }

  const processReset = async () => {
    const db = getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) return;

    const oneHourAgo = new Date(Date.now() - 3600000);
    const recentTokens = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.userId, user.id),
          gte(passwordResetTokens.createdAt, oneHourAgo),
          eq(passwordResetTokens.used, false),
        )
      );

    if (recentTokens.length >= EMAIL_RATE_LIMIT) return;

    if (!user.passwordHash && user.githubId) {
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
      return;
    }

    if (!user.passwordHash) return;

    await db
      .update(passwordResetTokens)
      .set({ used: true })
      .where(
        and(
          eq(passwordResetTokens.userId, user.id),
          eq(passwordResetTokens.used, false),
        )
      );

    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 3600000);

    await db.insert(passwordResetTokens).values({
      userId: user.id,
      token,
      expiresAt,
    });

    try {
      await sendEmail({
        to: email,
        subject: 'Reset your TinyOps password',
        react: createElement(PasswordReset, {
          resetUrl: `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/reset-password?token=${token}`,
          expiresIn: '1 hour',
          // userEmail: email — added in Phase 6 after PasswordResetProps is updated
        }),
      });
    } catch (emailErr) {
      try {
        await db
          .delete(passwordResetTokens)
          .where(eq(passwordResetTokens.token, token));
      } catch {
        // Token cleanup failed — orphaned token will expire in 1 hour
      }
      throw emailErr;
    }
  };

  try {
    await processReset();
  } catch (err) {
    console.error('[forgot-password] Reset failed:', {
      email: email.replace(/(.{2}).*(@.*)/, '$1***$2'),
      error: err instanceof Error ? err.message : 'Unknown error',
      timestamp: new Date().toISOString(),
    });
  }

  const elapsed = Date.now() - startTime;
  if (elapsed < MIN_RESPONSE_MS) {
    await new Promise((r) => setTimeout(r, MIN_RESPONSE_MS - elapsed));
  }

  return NextResponse.json({ success: true });
}
```

**Key changes from current code:**
- `processReset()` is now **awaited** — email actually sends before response
- `MIN_RESPONSE_MS = 1500` ensures constant response time regardless of user existence (timing-attack mitigation preserved)
- Rate limit query now filters `eq(passwordResetTokens.used, false)` so invalidated tokens don't count
- Token cleanup on email failure is wrapped in its own try/catch — if delete fails, the orphaned token expires in 1 hour and won't block future resets
- Structured error logging with masked email, error message, and timestamp
- Outer try/catch wraps the await — errors are logged but response still returns `{ success: true }` (anti-enumeration preserved)
- IP rate limit responses also pad to MIN_RESPONSE_MS for consistency

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification
- [ ] Submit forgot-password with valid email — email arrives, response takes ~1.5s consistently
- [ ] Submit with non-existent email — response still takes ~1.5s (no timing leak)
- [ ] If Resend API key is invalid — error is logged with masked email, user still sees success
- [ ] Rate limit: submit 3 times — 4th request doesn't generate a new token
- [ ] Used/invalidated tokens do not count against the rate limit

---

## Phase 2: Shared Error Alert Component — Replace border-l-4 Across ALL Auth Pages

### Overview
Extract the error alert pattern into a shared component using background-tint + icon (brand-compliant), then replace the `border-l-4 border-danger` pattern on login, signup, and reset-password pages. Create the `_components` directory under the `(auth)` route group.

### Implementation

#### 1. Create AuthErrorAlert component
**File**: `apps/web/src/app/(auth)/_components/auth-error-alert.tsx` (new file, new directory)

```tsx
'use client';

import { motion } from 'framer-motion';
import { AlertCircle } from 'lucide-react';

interface AuthErrorAlertProps {
  children: React.ReactNode;
}

export function AuthErrorAlert({ children }: AuthErrorAlertProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-start gap-2.5 rounded-lg bg-danger/5 px-3.5 py-3 ring-1 ring-inset ring-danger/10"
      role="alert"
    >
      <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-danger/15">
        <AlertCircle className="h-2.5 w-2.5 text-danger" />
      </div>
      <div className="flex-1">{children}</div>
    </motion.div>
  );
}
```

**Note:** Uses `role="alert"` only (which implies `aria-live="assertive"`). Do NOT add `aria-live="polite"` — it contradicts `role="alert"`.

#### 2. Replace on login page
**File**: `apps/web/src/app/(auth)/login/page.tsx`

**Add import:**
```tsx
import { AuthErrorAlert } from '../_components/auth-error-alert';
```

Replace the error block (lines 172-213). Remove the outer `<motion.div>` with `border-l-4` and the inline `<AlertCircle>`. Wrap the inner content with `<AuthErrorAlert>`:

```tsx
{error && (
  <AuthErrorAlert>
    <p className="text-xs text-danger">{error}</p>
    {error === 'This account uses GitHub to sign in.' && (
      <button
        type="button"
        onClick={handleGitHubLogin}
        className="text-xs text-accent hover:underline mt-1 inline-block"
      >
        Continue with GitHub
      </button>
    )}
    {error === 'Invalid email or password' && (
      <div className="flex gap-3 mt-1">
        <Link href="/forgot-password" className="text-xs text-accent hover:underline">
          Forgot password?
        </Link>
        <button
          type="button"
          onClick={handleGitHubLogin}
          className="text-xs text-accent hover:underline"
        >
          Try GitHub login
        </button>
      </div>
    )}
    {error.includes('Connection failed') && (
      <button type="button" onClick={() => setError('')} className="text-xs text-accent hover:underline mt-1 inline-block">
        Dismiss and retry
      </button>
    )}
  </AuthErrorAlert>
)}
```

Remove `AlertCircle` from the lucide-react import on line 7 (no longer needed directly).

Fix input heights — change `h-10` to `h-11` on:
- Email input (line 133)
- Password input (line 157)

Fix Button loading prop — change button (line 215-218):
```tsx
<Button type="submit" size="lg" className="w-full" disabled={!formValid} loading={loading} rightIcon={<ArrowRight className="h-4 w-4" />}>
  Sign in
</Button>
```

#### 3. Replace on signup page
**File**: `apps/web/src/app/(auth)/signup/page.tsx`

**Add import:**
```tsx
import { AuthErrorAlert } from '../_components/auth-error-alert';
```

Replace the error block (lines 209-230). Same approach: remove `border-l-4` outer div and inline `AlertCircle`, wrap content with `<AuthErrorAlert>`:

```tsx
{error && (
  <AuthErrorAlert>
    <p className="text-xs text-danger">{error}</p>
    {error.includes('already registered') && (
      <Link href="/login" className="text-xs text-accent hover:underline mt-1 inline-block">
        Log in instead?
      </Link>
    )}
    {error.includes('Connection failed') && (
      <button type="button" onClick={() => setError('')} className="text-xs text-accent hover:underline mt-1 inline-block">
        Dismiss and retry
      </button>
    )}
  </AuthErrorAlert>
)}
```

Remove `AlertCircle` from the lucide-react import. Fix input heights (`h-10` to `h-11`) on all inputs. Fix Button loading prop to use `rightIcon`.

#### 4. Replace on reset-password page
**File**: `apps/web/src/app/(auth)/reset-password/page.tsx`

**Add import:**
```tsx
import { AuthErrorAlert } from '../_components/auth-error-alert';
```

Replace the error block (lines 181-212). Same approach. Also make the inline resend form responsive:

```tsx
{error && (
  <AuthErrorAlert>
    <p className="text-xs text-danger">{error}</p>
    {(error.includes('expired') || error.includes('used') || error.includes('Invalid')) && (
      <div className="mt-3">
        {resendSent ? (
          <p className="text-xs text-content-secondary">Reset link sent. Check your email.</p>
        ) : resendError ? (
          <p className="text-xs text-danger">Failed to resend. Check your connection and try again.</p>
        ) : (
          <form onSubmit={handleResend} className="flex flex-col sm:flex-row gap-2">
            <input
              type="email"
              value={resendEmail}
              onChange={(e) => setResendEmail(e.target.value)}
              placeholder="Enter your email"
              className="flex-1 h-8 px-2.5 rounded-md bg-surface-secondary border border-edge text-xs text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-1 focus:ring-accent/30"
            />
            <Button type="submit" variant="secondary" size="sm" disabled={resendLoading || !resendEmail}>
              {resendLoading ? '...' : 'Resend'}
            </Button>
          </form>
        )}
      </div>
    )}
  </AuthErrorAlert>
)}
```

Remove `AlertCircle` from the lucide-react import.

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification
- [ ] Login page error states render with background-tint + icon pattern (no left border)
- [ ] Signup page error states render with same pattern
- [ ] Reset-password error states render with same pattern
- [ ] Inline resend form stacks vertically on mobile, horizontal on desktop
- [ ] Error animations still work (fade in, slide up)
- [ ] Screen readers announce errors via role="alert"

---

## Phase 3: Forgot-Password Page Rewrite

### Overview
Full rewrite of the forgot-password page with: network error handling with HTTP status differentiation, AnimatePresence transitions, Button `rightIcon` prop for correct loading state, rich success state with resend button and email typo recovery, improved copy, reduced-motion support, accessibility with persistent aria-live region, focus management, and support contact fallback.

### Implementation

#### 1. Rewrite forgot-password page
**File**: `apps/web/src/app/(auth)/forgot-password/page.tsx`

```tsx
'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AuthErrorAlert } from '../_components/auth-error-alert';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendCount, setResendCount] = useState(0);
  const [resendError, setResendError] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const cooldownRef = useRef(0);
  const successRef = useRef<HTMLHeadingElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const shouldReduceMotion = useReducedMotion();

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  // Resend cooldown timer (setTimeout per tick, re-fires via dep change)
  useEffect(() => {
    cooldownRef.current = resendCooldown; // Must sync ref BEFORE early return so ref reaches 0
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => {
      setResendCooldown((c) => c - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  // Hint timer (12s delay)
  useEffect(() => {
    if (!submitted) return;
    const timer = setTimeout(() => setShowHint(true), 12000);
    return () => clearTimeout(timer);
  }, [submitted]);

  // Focus management: move focus to success heading after transition
  useEffect(() => {
    if (submitted && successRef.current) {
      successRef.current.focus();
    }
  }, [submitted]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailValid || loading) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        if (res.status === 429) {
          setError('Too many requests. Please wait a few minutes and try again.');
        } else {
          setError('Something went wrong on our end. Please try again.');
        }
        return;
      }
      setSubmitted(true);
    } catch {
      setError('Connection failed. Check your network and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = useCallback(async () => {
    if (cooldownRef.current > 0 || resendLoading) return;
    setResendError(false);
    setResendLoading(true);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error('resend_failed');
      setResendCount((c) => c + 1);
      setResendCooldown(30);
    } catch {
      setResendError(true);
    } finally {
      setResendLoading(false);
    }
  }, [email, resendLoading]);

  const handleTryDifferentEmail = () => {
    setSubmitted(false);
    setShowHint(false);
    setResendCount(0);
    setResendCooldown(0);
    setResendError(false);
    setShouldSelectEmail(true);
  };

  // Auto-select email input when returning from success → form (after AnimatePresence exit completes)
  const [shouldSelectEmail, setShouldSelectEmail] = useState(false);
  useEffect(() => {
    if (shouldSelectEmail && !submitted && emailInputRef.current) {
      const timer = setTimeout(() => {
        emailInputRef.current?.focus();
        emailInputRef.current?.select();
        setShouldSelectEmail(false);
      }, 300); // Wait for AnimatePresence exit animation (250ms) + buffer
      return () => clearTimeout(timer);
    }
  }, [shouldSelectEmail, submitted]);

  const mailLink = (() => {
    const domain = email.split('@')[1];
    const links: Record<string, { label: string; url: string }> = {
      'gmail.com': { label: 'Open Gmail', url: 'https://mail.google.com/#search/from%3Anoreply%40tinyops.cc+subject%3Areset+newer_than%3A1h' },
      'outlook.com': { label: 'Open Outlook', url: 'https://outlook.live.com' },
      'hotmail.com': { label: 'Open Outlook', url: 'https://outlook.live.com' },
      'yahoo.com': { label: 'Open Yahoo Mail', url: 'https://mail.yahoo.com' },
    };
    return links[domain] ?? null;
  })();

  const slideVariants = shouldReduceMotion
    ? { enter: { opacity: 0 }, center: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        enter: (direction: number) => ({ opacity: 0, x: direction * 20 }),
        center: { opacity: 1, x: 0 },
        exit: (direction: number) => ({ opacity: 0, x: direction * -20 }),
      };

  // Persistent aria-live region outside AnimatePresence
  const statusText = submitted ? `Check your inbox. We sent a reset link to ${email}.` : '';

  return (
    <>
      {/* Always-mounted live region for screen readers */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {statusText}
      </div>

      <AnimatePresence mode="wait" custom={1}>
        {submitted ? (
          <motion.div
            key="success"
            custom={1}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: shouldReduceMotion ? 0 : 0.25 }}
          >
            <div className="text-center">
              {/* Pulse animation with Mail icon */}
              <div className="relative mx-auto mb-5 h-14 w-14">
                {!shouldReduceMotion && (
                  <motion.div
                    initial={{ scale: 0.8, opacity: 0.6 }}
                    animate={{ scale: 1.8, opacity: 0 }}
                    transition={{ duration: 0.8, ease: 'easeOut' }}
                    className="absolute inset-0 rounded-full bg-accent/20"
                  />
                )}
                <motion.div
                  initial={shouldReduceMotion ? { opacity: 0 } : { scale: 0.9, opacity: 0 }}
                  animate={shouldReduceMotion ? { opacity: 1 } : { scale: 1, opacity: 1 }}
                  transition={shouldReduceMotion ? { duration: 0 } : { delay: 0.1, type: 'spring', stiffness: 200, damping: 15 }}
                  className="relative flex h-14 w-14 items-center justify-center rounded-full bg-accent/10 ring-1 ring-inset ring-accent/15"
                >
                  <Mail className="h-5 w-5 text-accent" />
                </motion.div>
              </div>

              <h1
                ref={successRef}
                tabIndex={-1}
                className="text-xl font-semibold text-content-primary tracking-tight mb-2 outline-none"
              >
                Check your inbox
              </h1>
              <p className="text-sm text-content-tertiary mb-5">
                We sent a reset link to <span className="text-content-secondary font-medium">{email}</span>
              </p>

              {/* Immediate guidance */}
              <div className="text-xs text-content-tertiary space-y-1 mb-5">
                <p>The link expires in 1 hour. Check your spam folder if you don't see it.</p>
              </div>

              {/* Open email app link (if detected) */}
              {mailLink && (
                <a
                  href={mailLink.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs text-accent hover:text-accent-muted transition-colors mb-4"
                  aria-label={`${mailLink.label} (opens in new tab)`}
                >
                  {mailLink.label} &rarr;
                </a>
              )}

              {/* Resend + email typo recovery */}
              <div className="mb-5 space-y-2">
                {resendError && (
                  <p className="text-xs text-danger">Resend failed. Check your connection and try again.</p>
                )}
                {resendCount >= 5 ? (
                  <p className="text-xs text-content-tertiary">
                    Still not receiving emails? We're here to help.{' '}
                    <a
                      href={`mailto:support@tinyops.cc?subject=Password%20Reset%20Not%20Working&body=I%20tried%20to%20reset%20my%20password%20for%20${encodeURIComponent(email)}%20but%20didn't%20receive%20the%20email%20after%20multiple%20attempts.`}
                      className="text-accent hover:underline"
                    >
                      Contact support
                    </a>
                  </p>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleResend}
                    loading={resendLoading}
                    aria-disabled={resendCooldown > 0 || undefined}
                    className={resendCooldown > 0 ? 'pointer-events-none opacity-40' : ''}
                  >
                    <span aria-live="polite">
                      {resendCooldown > 0
                        ? `Resend available in ${resendCooldown}s`
                        : 'Resend reset email'}
                    </span>
                  </Button>
                )}

                <button
                  onClick={handleTryDifferentEmail}
                  className="block mx-auto text-xs text-content-tertiary hover:text-content-secondary transition-colors"
                >
                  Wrong email? Try a different one
                </button>
              </div>

              {/* Delayed hint */}
              <AnimatePresence>
                {showHint && (
                  <motion.p
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="text-xs text-content-tertiary mb-5"
                  >
                    If you signed up with GitHub, no password reset is needed.{' '}
                    <Link href="/login" className="text-accent hover:underline">Sign in with GitHub</Link>.
                  </motion.p>
                )}
              </AnimatePresence>

              <Link
                href="/login"
                className="text-sm text-content-tertiary hover:text-content-secondary transition-colors font-medium inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </Link>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="form"
            custom={-1}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: shouldReduceMotion ? 0 : 0.25 }}
          >
            <div className="text-center mb-8">
              <h1 className="text-xl font-semibold text-content-primary tracking-tight">Reset your password</h1>
              <p className="text-sm text-content-tertiary mt-1">Enter your email and we'll send a reset link</p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="email-input" className="text-xs font-medium text-content-secondary">
                  Email
                </label>
                <input
                  ref={emailInputRef}
                  id="email-input"
                  type="email"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setError(''); }}
                  placeholder="you@example.com"
                  required
                  autoFocus
                  aria-describedby={error ? 'email-error' : undefined}
                  className="w-full h-11 px-3 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
                />
              </div>

              {error && (
                <AuthErrorAlert>
                  <p id="email-error" className="text-xs text-danger">{error}</p>
                </AuthErrorAlert>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={!emailValid} loading={loading} rightIcon={<ArrowRight className="h-4 w-4" />}>
                Send reset link
              </Button>
            </form>

            <p className="text-center text-sm text-content-tertiary mt-6">
              <Link href="/login" className="text-accent hover:text-accent-muted transition-colors font-medium inline-flex items-center gap-1.5">
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to sign in
              </Link>
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
```

**Key design decisions:**
- **Button `rightIcon` prop**: ArrowRight passed via `rightIcon` — hidden automatically during loading by the Button component. Children always render; `rightIcon` does not.
- **HTTP status differentiation**: 429 shows "Too many requests", 5xx shows "Something went wrong on our end", catch (network) shows "Connection failed."
- **Double-click guard**: `if (loading) return;` at top of handleSubmit.
- **Email typo recovery**: "Wrong email? Try a different one" resets `submitted` state so the user can correct their email.
- **Resend error feedback**: Failed resend shows inline error, does NOT increment count or start cooldown.
- **Resend loading state**: `resendLoading` state disables the button and shows spinner during the fetch. Prevents double-clicks between cooldown periods.
- **Resend cooldown 30s, limit 5**: Reduced from 60s/3 per consumer review. Server-side 3/hour is the real protection.
- **Resend touch target**: Uses `<Button variant="ghost" size="sm">` (h-8 = 32px, acceptable for secondary action; still above WCAG minimum for text targets). Uses `aria-disabled` instead of native `disabled` during cooldown to keep button in tab order for screen readers.
- **`useCallback` deps**: Uses `cooldownRef` for the guard check — prevents unnecessary re-creation every second during countdown. `resendLoading` in deps prevents concurrent requests.
- **Email typo auto-select**: `handleTryDifferentEmail` sets `shouldSelectEmail` flag. A `useEffect` waits 300ms (for AnimatePresence exit animation to complete) then calls `.focus()` + `.select()`. The `requestAnimationFrame` approach was rejected because it fires before AnimatePresence unmounts the success panel, making the input ref null.
- **cooldownRef sync**: `cooldownRef.current = resendCooldown` is set BEFORE the early return in the cooldown effect. Without this, the ref would stay at 1 when the countdown reaches 0, permanently blocking the resend button.
- **Actionable text readability**: All guidance, error, and support text uses `text-xs` (12px minimum) instead of `text-2xs`. Only decorative labels use `text-2xs`.
- **`prefers-reduced-motion`**: `useReducedMotion()` from framer-motion controls all animation durations. Pulse animation skipped entirely; slide transitions use opacity-only.
- **Persistent aria-live region**: Always-mounted `sr-only` div outside AnimatePresence ensures screen readers announce the status change regardless of animation timing.
- **Focus management**: `successRef` moves focus to the "Check your inbox" heading after transition.
- **Hint timer 12s**: Increased from 8s to avoid premature doubt. Hint copy improved: "If you signed up with GitHub, no password reset is needed."
- **Gmail deep link**: Includes search query `from:tinyops subject:reset newer_than:1h` for faster email discovery.
- **Support mailto pre-filled**: Subject and body include context about the failed reset and the user's email.
- **Copy consistency**: All "Back to login" links standardized to "Back to sign in" to match the login page terminology.

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes
- [ ] No unused imports (LogoMark not imported, Github not imported)

#### Manual Verification
- [ ] Form → success transition is smooth slide animation (or opacity-only if reduced motion)
- [ ] Button shows spinner while loading, ArrowRight hidden (not simultaneous)
- [ ] Network error shows "Connection failed" error alert (not success screen)
- [ ] 429 response shows "Too many requests" error
- [ ] 500 response shows "Something went wrong on our end" error
- [ ] Success screen shows email address inline, expiry + spam guidance immediately
- [ ] "Open Gmail" link appears for @gmail.com with search query, not for other domains
- [ ] Resend button (ghost variant) has adequate touch target
- [ ] Resend works with 30s cooldown; failed resend shows error and doesn't consume count
- [ ] After 5 resends, support contact with pre-filled mailto replaces resend
- [ ] "Wrong email? Try a different one" resets to form with email pre-filled
- [ ] Hint appears after 12 seconds with clear GitHub guidance
- [ ] "Back to sign in" text consistent everywhere
- [ ] Screen reader announces success via persistent aria-live region
- [ ] Focus moves to success heading after transition
- [ ] `prefers-reduced-motion` disables animations

---

## Phase 4: Reset-Password Page Upgrade

### Overview
Add auto-redirect to login after successful password reset (5s countdown, cancellable on user interaction), fix error alert pattern, fix resend error handling, add `autocomplete="new-password"`, add accessibility attributes, fix Button loading prop, standardize "Back to sign in" copy.

### Implementation

#### 1. Update imports
**File**: `apps/web/src/app/(auth)/reset-password/page.tsx`

Update React import to include `useEffect` and `useRef`:
```tsx
import { Suspense, useState, useEffect, useRef } from 'react';
```

Add new imports:
```tsx
import { AuthErrorAlert } from '../_components/auth-error-alert';
```

Remove `AlertCircle` from lucide-react import (provided by AuthErrorAlert).

#### 2. Add auto-redirect on success (cancellable)
Add countdown state and ref:
```tsx
const [redirectCancelled, setRedirectCancelled] = useState(false);
const redirectTimer = useRef<ReturnType<typeof setTimeout>>(null);
```

Auto-redirect effect (cancels on user interaction):
```tsx
useEffect(() => {
  if (!success || redirectCancelled) return;
  redirectTimer.current = setTimeout(() => {
    router.push('/login');
  }, 5000);
  return () => {
    if (redirectTimer.current) clearTimeout(redirectTimer.current);
  };
}, [success, redirectCancelled, router]);
```

#### 2b. Fix resend error handling
Update `handleResend` to only show "Reset link sent" on success:
```tsx
const [resendError, setResendError] = useState(false);

const handleResend = async (e: React.FormEvent) => {
  e.preventDefault();
  if (!resendEmail) return;
  setResendLoading(true);
  setResendError(false);
  try {
    await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: resendEmail }),
    });
    setResendSent(true);
  } catch {
    setResendError(true);
  } finally {
    setResendLoading(false);
  }
};
```

Updated success state:
```tsx
if (success) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="text-center"
      role="status"
      onMouseDown={() => setRedirectCancelled(true)}
    >
      <motion.div
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 200, damping: 20 }}
        className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 ring-1 ring-inset ring-accent/15"
      >
        <Check className="h-5 w-5 text-accent" />
      </motion.div>
      <h1 className="text-xl font-semibold text-content-primary tracking-tight mb-2">
        Password updated
      </h1>
      <p className="text-sm text-content-tertiary mb-6">
        {redirectCancelled
          ? 'Your password has been changed.'
          : "You'll be redirected to sign in shortly."}
      </p>
      <Link href="/login" onClick={() => setRedirectCancelled(true)}>
        <Button size="lg">Sign in now</Button>
      </Link>
    </motion.div>
  );
}
```

**Note:** Uses `role="status"` (which implies `aria-live="polite"`) — do NOT add both. 5-second timeout gives users time to read. Copy says "shortly" instead of showing the countdown number to avoid urgency. Auto-redirect cancels on any user interaction (mouse click, "Sign in now" click). Copy changes to static message after cancellation.

#### 2c. Standardize "Back to sign in" copy
Update the "Back to login" link at the bottom of the reset-password page to "Back to sign in" for consistency with the login page and forgot-password page.

#### 3. Add `role="status"` to invalid-link state
```tsx
if (!token) {
  return (
    <div className="text-center" role="status">
      <h1 className="text-xl font-semibold text-content-primary tracking-tight mb-2">Invalid link</h1>
      <p className="text-sm text-content-tertiary mb-6">
        This reset link appears incomplete. Try clicking the link again directly from your email, or request a new one.
      </p>
      <Link href="/forgot-password">
        <Button variant="secondary" size="md">Request a new link</Button>
      </Link>
    </div>
  );
}
```

#### 4. Fix password input
Add `autocomplete="new-password"` and increase height:
```tsx
<input
  id="password-input"
  type={showPassword ? 'text' : 'password'}
  value={password}
  onChange={(e) => { setPassword(e.target.value); setError(''); }}
  placeholder="Create a new password"
  required
  autoFocus
  autoComplete="new-password"
  className="w-full h-11 px-3 pr-10 rounded-lg bg-surface-secondary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
/>
```

#### 5. Add password strength a11y
Add `aria-label` to the strength bar container:
```tsx
<div
  className="flex items-center gap-1"
  role="progressbar"
  aria-label={`Password strength: ${passwordChecks.filter(c => c.met).length} of ${passwordChecks.length} requirements met`}
  aria-valuenow={passwordChecks.filter(c => c.met).length}
  aria-valuemin={0}
  aria-valuemax={passwordChecks.length}
>
```

#### 6. Fix Button loading prop
```tsx
<Button type="submit" size="lg" className="w-full" disabled={!formValid} loading={loading} rightIcon={<ArrowRight className="h-4 w-4" />}>
  Update password
</Button>
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification
- [ ] "Password updated" screen shows with check icon spring animation
- [ ] Auto-redirects to /login after ~5 seconds
- [ ] Auto-redirect cancels if user clicks anywhere on the success screen
- [ ] "Sign in now" button works for immediate redirect and cancels timer
- [ ] After cancellation, copy changes from "redirected shortly" to static message
- [ ] Invalid link state shows improved copy about truncated links
- [ ] Error states use background-tint + icon pattern (no left border)
- [ ] Inline resend form stacks vertically on mobile
- [ ] Failed resend shows error message, does not show "Reset link sent"
- [ ] Password input height is 44px, has `autocomplete="new-password"`
- [ ] Password manager prompts to save/update credentials
- [ ] Password strength bar has proper aria attributes
- [ ] Button shows spinner during loading, ArrowRight hidden
- [ ] "Back to sign in" text matches other auth pages

---

## Phase 5: Login Page — Additional Fixes

### Overview
Fix Button loading prop usage on login page (ArrowRight as `rightIcon`).

### Implementation

**File**: `apps/web/src/app/(auth)/login/page.tsx`

The error pattern and input heights are already fixed in Phase 2. This phase adds the Button loading prop fix:

```tsx
<Button type="submit" size="lg" className="w-full" disabled={!formValid} loading={loading} rightIcon={<ArrowRight className="h-4 w-4" />}>
  Sign in
</Button>
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/web typecheck` passes

#### Manual Verification
- [ ] Login button shows spinner during loading, ArrowRight hidden

---

## Phase 6: Email Template Enhancement

### Overview
Add the user's email address and cross-device note to the password-reset email template so multi-account users know which account the reset is for.

### Implementation

#### 1. Update PasswordReset email template
**File**: `packages/email/src/templates/password-reset.tsx`

Update interface:
```tsx
export interface PasswordResetProps {
  resetUrl: string;
  expiresIn: string;
  userEmail?: string;
}
```

Add email display after the introductory text:
```tsx
{userEmail && (
  <Text style={{ fontSize: '14px', color: '#a3a3a3', marginBottom: '16px' }}>
    Account: <strong style={{ color: '#e5e5e5' }}>{userEmail}</strong>
  </Text>
)}
```

Add cross-device note after the CTA button:
```tsx
<Text style={{ fontSize: '12px', color: '#737373', marginTop: '12px' }}>
  You can open this link on any device.
</Text>
```

**Note:** Match the exact style patterns used by the existing template (Layout, Text components from React Email). Read the actual template during implementation to match the design tokens.

#### 2. Update API route to pass userEmail
**File**: `apps/web/src/app/api/auth/forgot-password/route.ts`

After updating the `PasswordResetProps` interface, uncomment `userEmail: email` in the `createElement(PasswordReset, { ... })` call that was stubbed in Phase 1:
```typescript
react: createElement(PasswordReset, {
  resetUrl: `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/reset-password?token=${token}`,
  expiresIn: '1 hour',
  userEmail: email,
}),
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/email typecheck` passes (if applicable)
- [ ] `pnpm --filter @tinyops/web typecheck` passes

#### Manual Verification
- [ ] Password reset email shows account email address
- [ ] Email includes "You can open this link on any device" note
- [ ] Email renders correctly in preview (if email preview tool exists)

---

## Phase 7: Testing

### Overview
Write unit and integration tests for the backend changes (timing padding, rate limit, error handling, token cleanup) and frontend changes (network error handling, HTTP status differentiation, resend, transitions, email typo recovery).

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests

**Backend — `apps/web/src/app/api/auth/forgot-password/route.test.ts` (new file):**

1. **Timing padding**: Mock `processReset` to complete in 100ms. Verify response takes >= 1500ms. Then mock to complete in 2000ms. Verify response takes >= 2000ms (no artificial delay when operation takes longer than minimum).
2. **Successful email send**: Mock DB and sendEmail. Verify `sendEmail` is called with correct args including `userEmail`. Verify response is `{ success: true }`.
3. **Email send failure + token cleanup**: Mock DB insert to succeed, mock sendEmail to throw. Verify token is deleted from DB. Verify response is still `{ success: true }`.
4. **Email send failure + token cleanup failure**: Mock both sendEmail and db.delete to throw. Verify response is still `{ success: true }` and the email error (not the delete error) is logged.
5. **Rate limit respects only unused tokens**: Insert 3 tokens with `used: false`. Verify 4th request doesn't call sendEmail. Then mark 1 token as `used: true`. Verify the next request does send.
6. **Non-existent email**: Submit non-existent email. Verify response is `{ success: true }` and no email sent. Verify response takes >= 1500ms.
7. **GitHub-only account**: Mock user with githubId and no passwordHash. Verify OauthLoginHelp email is sent instead.
8. **Invalid email format**: Submit invalid email. Verify immediate `{ success: true }` response (no processing).
9. **IP rate limit returns 429**: Exceed IP rate limit. Verify response status is 429 and still takes >= 1500ms.

**Frontend — `apps/web/src/app/(auth)/forgot-password/page.test.tsx` (new file):**

1. **Network error shows "Connection failed"**: Mock fetch to throw. Verify error message "Connection failed" is shown, NOT the success screen.
2. **429 response shows rate limit message**: Mock fetch to return 429. Verify "Too many requests" error displayed.
3. **500 response shows server error message**: Mock fetch to return 500. Verify "Something went wrong on our end" error displayed.
4. **Successful submit shows success screen**: Mock fetch to return ok. Verify success state renders with email address.
5. **Resend button cooldown**: Click resend. Verify button shows countdown text. Verify button is disabled during cooldown.
6. **Failed resend shows error and doesn't consume count**: Mock resend fetch to throw. Verify "Resend failed" message shown. Verify count NOT incremented.
7. **Resend limit shows support contact with pre-filled mailto**: Click resend 5 times. Verify support email link appears with `?subject=` in href.
8. **Email typo recovery**: Click "Wrong email? Try a different one". Verify form reappears with email pre-filled. Verify resend count is reset.
9. **Button uses rightIcon prop**: Submit form. Verify ArrowRight is not visible during loading. Verify spinner is visible.
10. **Double-click prevention**: Rapidly fire two submits. Verify fetch is called only once.
11. **Reduced motion**: Mock `useReducedMotion` to return true. Verify animations use duration 0 and pulse is not rendered.

**Frontend — `apps/web/src/app/(auth)/reset-password/page.test.tsx` (new file):**

1. **Auto-redirect on success**: Mock successful password reset. Verify `router.push('/login')` is called after ~5 seconds.
2. **Auto-redirect cancels on interaction**: Mock success. Simulate click on success screen. Verify `router.push` is NOT called after 5 seconds.
3. **Error alert uses background-tint pattern**: Trigger error state. Verify `border-l-4` class is NOT present. Verify `ring-1` class is present.
4. **Resend failure shows error**: Mock resend fetch to throw. Verify "Failed to resend" message. Verify "Reset link sent" NOT shown.
5. **Invalid link shows improved copy**: Render without token. Verify "appears incomplete" text is shown.
6. **Password input has autocomplete**: Verify `autocomplete="new-password"` attribute.
7. **Button uses rightIcon prop**: Verify ArrowRight hidden during loading.
8. **"Back to sign in" copy**: Verify link text matches other auth pages.

#### Integration Tests

1. **Full forgot-password flow**: Submit email → verify API response → verify frontend transitions to success state → verify resend works → verify email typo recovery → verify hint at 12s
2. **Full reset-password flow**: Load with valid token → submit new password → verify auto-redirect to login after countdown

### Success Criteria

#### Automated Verification
- [ ] All new tests pass: `pnpm --filter @tinyops/web test`
- [ ] No regressions in existing tests

---

## Performance Considerations

- **Timing padding adds ~1.5s to every forgot-password request**: This is intentional for security. The UX impact is mitigated by the Button loading spinner, which communicates "working" during the wait. If the actual operation takes longer than 1.5s (slow Resend API), no artificial delay is added.
- **AnimatePresence import**: While framer-motion's `motion` is already loaded by the auth layout, `AnimatePresence` is a separate export that adds a small amount to the bundle. The impact is minimal since tree-shaking only adds the specific module weight.
- **Resend cooldown is client-side only**: The server-side rate limit (3 unused tokens per email per hour) is the real protection. The client-side 30s cooldown is UX sugar to prevent accidental spam. It resets on page refresh, which is acceptable — the server limit is authoritative.
- **cooldownRef avoids re-render churn**: The `handleResend` callback uses a ref instead of state for the cooldown check, preventing recreation on every tick.

## File Change Summary

| File | Change Type | Phase |
|------|------------|-------|
| `apps/web/src/app/api/auth/forgot-password/route.ts` | Major rewrite | 1 |
| `apps/web/src/app/(auth)/_components/auth-error-alert.tsx` | New file (new directory) | 2 |
| `apps/web/src/app/(auth)/login/page.tsx` | Error pattern + input heights + Button rightIcon | 2, 5 |
| `apps/web/src/app/(auth)/signup/page.tsx` | Error pattern + input heights + Button rightIcon | 2 |
| `apps/web/src/app/(auth)/forgot-password/page.tsx` | Full rewrite | 3 |
| `apps/web/src/app/(auth)/reset-password/page.tsx` | Auto-redirect (cancellable) + error pattern + resend error handling + input height + autocomplete + Button rightIcon + "Back to sign in" + a11y | 4 |
| `packages/email/src/templates/password-reset.tsx` | Add userEmail prop + cross-device note | 6 |
| `apps/web/src/app/api/auth/forgot-password/route.test.ts` | New file | 7 |
| `apps/web/src/app/(auth)/forgot-password/page.test.tsx` | New file | 7 |
| `apps/web/src/app/(auth)/reset-password/page.test.tsx` | New file | 7 |

## References

- Issue: [#212](https://github.com/Okekejr/tinyops/issues/212)
- Business Architect Review: Conducted in-conversation (2026-05-02)
- UX Strategist Review: Conducted in-conversation (2026-05-02)
- Consumer Advocate Review: Conducted in-conversation (2026-05-02)
- Validation Review: Conducted in-conversation (2026-05-02)
- Senior Engineer Review: Conducted in-conversation (2026-05-02)
- Button component: `apps/web/src/components/ui/button.tsx` — `loading` replaces `leftIcon` with spinner, hides `rightIcon`, always renders `children`
- Auth layout: `apps/web/src/app/(auth)/layout.tsx`
- Token schema: `packages/db/src/schema/password-reset-tokens.ts`
- Email templates: `packages/email/src/templates/password-reset.tsx`, `packages/email/src/templates/oauth-login-help.tsx`
