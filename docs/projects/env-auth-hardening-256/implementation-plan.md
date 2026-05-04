## AI Context Summary

- **Purpose**: Fix missing auth env vars in `.env.example`, eliminate production URL fallback, add startup env validation, harden OAuth/reset-password UX, and clear token from browser history
- **Use When**: Implementing issue #256 and all findings from business/UX/consumer/senior/validation reviews
- **Key Components**: `.env.example`, env validation module, forgot-password route, reset-password page, login/signup Server Component wrappers, auth config, middleware
- **Critical Dependencies**: `@t3-oss/env-nextjs`, `zod` (new dependencies)
- **Common Patterns**: T3 Env validation, Server Component prop-passing for auth config, conditional provider rendering, `useRef` token capture, post-success `replaceState` token clearing
- **Related Files**: `apps/web/.env.example`, `apps/web/src/env.ts`, `apps/web/src/lib/auth.ts`, `apps/web/src/app/api/auth/forgot-password/route.ts`, `apps/web/src/app/(auth)/reset-password/page.tsx`, `apps/web/src/app/(auth)/login/page.tsx`, `apps/web/src/app/(auth)/signup/page.tsx`, `apps/web/src/middleware.ts`, `apps/web/src/app/unsubscribe/[token]/page.tsx`

# Issue #256: Env Auth Hardening Implementation Plan

## Skills To Be Used

- **manage-tests**: Use in Phase 6 for env validation tests

## Overview

Issue #256 identified that `apps/web/.env.example` is missing 4 critical auth environment variables, causing silent auth failures for new contributors. Three parallel reviews (business, UX, consumer) expanded the scope to include: a hardcoded production URL fallback bug, password reset token exposure in browser history, no startup-time env validation, a broken GitHub OAuth button when credentials are missing, and a misleading OAuth error message.

This plan addresses all findings in 6 phases, ordered by dependency and risk.

## Current State Analysis

### What exists now:

- **`apps/web/.env.example`** (12 lines): Only documents `NEXT_PUBLIC_API_URL` and 6 Stripe price IDs. Missing `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`.
- **`apps/api/.env.example`** (38 lines): Comprehensive, with sections and inline comments. The frontend should match this standard.
- **No env validation**: Zero `@t3-oss/env-nextjs` or Zod usage. Missing vars produce silent runtime failures.
- **Production URL fallback**: `forgot-password/route.ts:82,89,121` uses `process.env.NEXTAUTH_URL || 'https://tinyops.cc'` — sends dev/staging users to production.
- **Token in URL**: `reset-password/page.tsx:38` reads `?token=` from URL but never clears it from browser history.
- **Unconditional GitHub button**: `login/page.tsx:102-113` and `signup/page.tsx:108-119` always render "Continue with GitHub" even when `GITHUB_CLIENT_ID` is empty string.
- **Misleading OAuth error**: `login/page.tsx:37-38` shows "This can happen with org SSO policies" when the real cause is missing credentials.
- **GitHub provider with empty fallback**: `auth.ts:163-166` uses `?? ''` which silently passes empty strings to GitHub OAuth.

### Key Discoveries:
- `auth.ts:223` uses `process.env.NEXTAUTH_SECRET!` (non-null assertion) with no validation
- `middleware.ts:13` reads `process.env.NEXTAUTH_SECRET` directly with no fallback — undefined secret means all users appear unauthenticated
- `api-client.ts:4` has its own fallback: `process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'`
- `price-ids.ts:7-17` allows Stripe price IDs to be `undefined` (acceptable — billing degrades gracefully)
- `zod` is not installed in `@tinyops/web` — needs to be added as a dependency
- The web app uses `next@^14.2.0` with `next-auth@^4.24.0`

## What We're NOT Doing

- Migrating password reset to OTP/code-based flow (future enhancement, different architecture)
- Adding PKCE token exchange pattern (future enhancement)
- Writing tests for Schedule Guard or PR Health Slack services (unrelated, separate issue)
- Adding a CLI setup wizard (`pnpm setup`) (nice-to-have, not blocking)
- Adding a dev-mode health check endpoint or diagnostics page (future enhancement)
- Changing the `apps/api/.env.example` (already comprehensive)
- Migrating the in-memory rate limit Map in `forgot-password/route.ts` to Redis (pre-existing issue from #246 scope, not introduced by this plan)
- Validating GitHub OAuth credentials against GitHub's API at startup (only checking presence, not validity)
- Full-stack setup documentation (this plan scopes to web auth env; API/DB/Redis setup is a separate concern)

## Implementation Approach

**Phase 1** updates the `.env.example` file — zero risk, immediate value.
**Phase 2** installs dependencies and creates the env validation module — the foundation for all other phases.
**Phase 3** fixes the production URL fallback — the highest-severity bug.
**Phase 4** hardens the auth UX — conditional GitHub button, better error messages, token clearing.
**Phase 5** wires env validation into all consumers — replaces raw `process.env` access.
**Phase 6** adds tests for the new env validation and modified auth flows.

---

## Phase 1: Update `.env.example`

### Overview
Expand the frontend `.env.example` to document all required variables with section headers, generation instructions, and setup URLs. Match the quality of `apps/api/.env.example`.

### Implementation:

#### 1. Rewrite `apps/web/.env.example`
**File**: `apps/web/.env.example`
**Changes**: Complete rewrite with all auth vars, sections, and inline guidance

```bash
# TinyOps Web - Environment Variables
# Copy to .env.local and fill in the values.
# Required vars are marked — the app will fail at startup if they're missing.
#
# Quick start:
#   cp apps/web/.env.example apps/web/.env.local
#   # Fill in NEXTAUTH_SECRET (see below), then:
#   pnpm --filter @tinyops/web dev
#
# This covers the web app only. For the full local stack (API + database),
# see also: apps/api/.env.example
# Start the API with: pnpm --filter @tinyops/api dev

# --- Core (required) ------------------------------------------------
NEXT_PUBLIC_API_URL=http://localhost:3001

# --- Authentication (required) --------------------------------------
# Generate with: openssl rand -base64 32
NEXTAUTH_SECRET=
# Must match the URL where the app is running
NEXTAUTH_URL=http://localhost:3000

# --- GitHub OAuth (optional — email/password auth works without these)
# Create an OAuth App: https://github.com/settings/developers
# Set Authorization callback URL to: http://localhost:3000/api/auth/callback/github
# After configuring, verify at: /api/auth/providers (should list "github")
# Both must be set together, or both left empty.
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# --- Stripe (optional for local dev — billing features degrade gracefully)
# Get price IDs from Stripe Dashboard > Products
NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID=price_...
NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID=price_...

# --- Advanced -------------------------------------------------------
# Set to "true" to skip env validation (CI, testing, partial builds)
# SKIP_ENV_VALIDATION=true
```

### Success Criteria:

#### Automated Verification:
- [ ] File contains `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`
- [ ] File contains generation instructions (`openssl rand -base64 32`)
- [ ] File contains GitHub OAuth App creation URL
- [ ] File contains callback URL for GitHub OAuth

#### Manual Verification:
- [ ] Sections are clearly separated and scannable
- [ ] Required vs optional vars are clearly labeled
- [ ] A new developer can follow the file to set up auth without reading source code

---

## Phase 2: Install Dependencies and Create Env Validation Module

### Overview
Install `@t3-oss/env-nextjs` and `zod`, then create `apps/web/src/env.ts` with typed, validated environment variables. This module validates all required vars at import time (dev server start / build), producing actionable error messages.

### Implementation:

#### 1. Install dependencies
```bash
pnpm --filter @tinyops/web add @t3-oss/env-nextjs @t3-oss/env-core zod
```

Note: `@t3-oss/env-core` is a transitive dependency of `@t3-oss/env-nextjs`, but we list it explicitly because we import `StandardSchemaV1` from it for the `onValidationError` type. Under pnpm strict hoisting, transitive deps are not guaranteed to be directly importable.

#### 2. Create `apps/web/src/env.ts`
**File**: `apps/web/src/env.ts` (new file)
**Changes**: Zod-validated env schema with T3 Env

```typescript
import { createEnv } from '@t3-oss/env-nextjs';
import type { StandardSchemaV1 } from '@t3-oss/env-core';
import { z } from 'zod';

function formatValidationErrors(
  issues: readonly StandardSchemaV1.Issue[],
): never {
  const lines = issues.map((issue) => {
    const path = issue.path
      ?.map((p) => (typeof p === 'object' ? String(p.key) : String(p)))
      .join('.') ?? '(unknown)';
    return `  ${path}: ${issue.message}`;
  });
  const msg = [
    '',
    '[TinyOps] Invalid environment variables:',
    '',
    ...lines,
    '',
    'Copy apps/web/.env.example to apps/web/.env.local and fill in the values.',
    '',
  ].join('\n');
  throw new Error(msg);
}

export const env = createEnv({
  server: {
    NEXTAUTH_SECRET: z
      .string()
      .min(1, 'Required. Generate with: openssl rand -base64 32'),
    NEXTAUTH_URL: z
      .string()
      .url('Must be a valid URL (e.g. http://localhost:3000)'),
    GITHUB_CLIENT_ID: z.string().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  },
  client: {
    NEXT_PUBLIC_API_URL: z.string().url(),
    NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID: z.string().optional(),
    NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID: z.string().optional(),
  },
  runtimeEnv: {
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET,
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID,
    NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_PRO_ANNUAL_PRICE_ID,
    NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_TEAM_MONTHLY_PRICE_ID,
    NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_TEAM_ANNUAL_PRICE_ID,
    NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_MONTHLY_PRICE_ID,
    NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_BUSINESS_ANNUAL_PRICE_ID,
  },
  onValidationError: formatValidationErrors,
  emptyStringAsUndefined: true,
  skipValidation: process.env.SKIP_ENV_VALIDATION === 'true',
});
```

After `createEnv`, add the paired validation and helper export:

```typescript
if (
  (env.GITHUB_CLIENT_ID && !env.GITHUB_CLIENT_SECRET) ||
  (!env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET)
) {
  throw new Error(
    '[TinyOps] GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must both be set or both be empty.\n' +
    'Create a GitHub OAuth App at https://github.com/settings/developers'
  );
}

export function isGitHubOAuthConfigured(): boolean {
  return !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);
}
```

**Design decisions:**
- `NEXTAUTH_SECRET` and `NEXTAUTH_URL` are **required** — app won't start without them
- `NEXTAUTH_SECRET` uses `.min(1)` (non-empty) instead of `.min(32)` — base64 string length does not equal byte count (`openssl rand -base64 32` produces 44 chars). Validating entropy from string length is misleading, so we validate presence only
- `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` are **optional** with `.min(1)` — empty strings are treated as unset via `emptyStringAsUndefined: true`, preventing `GITHUB_CLIENT_ID=placeholder` from appearing "configured" when blank
- Stripe price IDs are **optional** — billing features already handle undefined
- `onValidationError` custom formatter produces human-readable terminal output with copy-paste fix instructions, not raw Zod JSON
- `emptyStringAsUndefined: true` ensures empty env vars (`VAR=`) are treated as missing
- `skipValidation` escape hatch for CI/test environments via `SKIP_ENV_VALIDATION=true`
- `isGitHubOAuthConfigured()` helper used by login/signup Server Component wrappers to pass a boolean prop to client forms

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web exec tsc --noEmit` passes
- [ ] `apps/web/src/env.ts` exports `env` and `isGitHubOAuthConfigured`
- [ ] App fails to start with clear error when `NEXTAUTH_SECRET` is missing
- [ ] App fails to start with clear error when `NEXTAUTH_URL` is missing
- [ ] App starts successfully when only GitHub OAuth vars are missing (they're optional)
- [ ] Setting `GITHUB_CLIENT_ID=` (empty) does not count as "set" (emptyStringAsUndefined)

#### Manual Verification:
- [ ] Remove `NEXTAUTH_SECRET` from `.env.local`, run `pnpm --filter @tinyops/web dev` — see formatted `[TinyOps]` error message with `openssl rand -base64 32` instruction and `.env.example` reference
- [ ] Set `GITHUB_CLIENT_ID` without `GITHUB_CLIENT_SECRET` — see paired validation error
- [ ] Set `GITHUB_CLIENT_ID=` (empty string) — app starts normally (treated as unset)

---

## Phase 3: Fix Production URL Fallback

### Overview
Replace all 3 instances of `process.env.NEXTAUTH_URL || 'https://tinyops.cc'` in `forgot-password/route.ts` with the validated `env.NEXTAUTH_URL`. Since Phase 2 makes `NEXTAUTH_URL` required at startup, the fallback is no longer needed.

### Implementation:

#### 1. Update `apps/web/src/app/api/auth/forgot-password/route.ts`
**File**: `apps/web/src/app/api/auth/forgot-password/route.ts`
**Changes**: Import `env` from `@/env`, replace all 3 fallback patterns

**Line 1 (add import):**
```typescript
import { env } from '@/env';
```

**Line 82 (replace):**
```typescript
// Before:
const loginUrl = `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/login`;
// After:
const loginUrl = `${env.NEXTAUTH_URL}/login`;
```

**Line 89 (replace):**
```typescript
// Before:
appUrl: process.env.NEXTAUTH_URL || 'https://tinyops.cc',
// After:
appUrl: env.NEXTAUTH_URL,
```

**Line 121 (replace):**
```typescript
// Before:
resetUrl: `${process.env.NEXTAUTH_URL || 'https://tinyops.cc'}/reset-password?token=${token}`,
// After:
resetUrl: `${env.NEXTAUTH_URL}/reset-password?token=${token}`,
```

### Success Criteria:

#### Automated Verification:
- [ ] `grep -r "tinyops.cc" apps/web/src/app/api/auth/forgot-password/` returns zero results
- [ ] TypeScript compiles without errors
- [ ] No hardcoded production URLs remain in the forgot-password route

#### Manual Verification:
- [ ] Trigger forgot-password in dev → email contains `http://localhost:3000/reset-password?token=...` (not `https://tinyops.cc`)

---

## Phase 4: Harden Auth UX

### Overview
Four changes: (a) refactor login/signup pages to use Server Component wrappers that pass `githubEnabled` as a prop — eliminating layout shift, fetch races, and loading states entirely, (b) fix the misleading OAuth error message and gate error recovery actions behind `githubEnabled`, (c) clear the reset token from browser history after successful password reset using `useRef` for safe token capture, (d) add proper accessibility attributes.

### Implementation:

#### 1. Refactor login page into Server Component wrapper + Client form
**Why Server Component instead of API endpoint:** All four reviews flagged the original `/api/auth/config` fetch approach as problematic — it introduces layout shift (CLS violation), a fetch race where users can click a broken button before the response arrives, a failure mode where network errors hide a working GitHub button, and unnecessary per-mount HTTP requests. A Server Component wrapper passes the boolean as a prop at render time, eliminating all of these at the architecture level. This matches patterns used by Vercel and Linear.

**File**: `apps/web/src/app/(auth)/login/page.tsx`
**Changes**: Split into Server Component (page) + Client Component (form)

The page becomes a thin Server Component. **Important:** The client `LoginForm` still uses `useSearchParams()` (for reading `callbackUrl` and `error` query params), which requires a `<Suspense>` boundary in production builds per Next.js docs:
```typescript
import { Suspense } from 'react';
import { isGitHubOAuthConfigured } from '@/env';
import { LoginForm } from './_components/login-form';

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
    }>
      <LoginForm githubEnabled={isGitHubOAuthConfigured()} />
    </Suspense>
  );
}
```

Move the existing `LoginForm` client component to `apps/web/src/app/(auth)/login/_components/login-form.tsx`, adding a `githubEnabled` prop:
```typescript
'use client';
// ... existing imports ...

interface LoginFormProps {
  githubEnabled: boolean;
}

export function LoginForm({ githubEnabled }: LoginFormProps) {
  // ... existing state (remove githubEnabled state/fetch) ...
```

Wrap the GitHub button AND the "or" divider in the `githubEnabled` conditional:
```typescript
{githubEnabled && (
  <>
    <button
      onClick={handleGitHubLogin}
      disabled={githubLoading || loading}
      className="w-full flex items-center justify-center gap-2.5 h-11 rounded-lg bg-[#24292f] text-white text-sm font-medium hover:bg-[#2d333b] active:scale-[0.98] transition-all duration-150 mb-6 disabled:opacity-60 disabled:pointer-events-none"
    >
      {githubLoading ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <Github className="h-4.5 w-4.5" />
      )}
      {githubLoading ? 'Redirecting...' : 'Continue with GitHub'}
    </button>

    <div className="flex items-center gap-3 mb-6" role="separator" aria-orientation="horizontal">
      <div className="h-px flex-1 bg-edge" />
      <span className="text-2xs text-content-tertiary uppercase tracking-wider">or</span>
      <div className="h-px flex-1 bg-edge" />
    </div>
  </>
)}
```

Fix the OAuth error message AND gate error recovery actions behind `githubEnabled`:
```typescript
if (authError === 'OAuthCallback') {
  setError('GitHub authentication failed. Try again or sign in with email.');
}

// In the error display section, gate GitHub-related recovery actions:
{error === 'This account uses GitHub to sign in.' && githubEnabled && (
  <button onClick={handleGitHubLogin} className="text-xs text-accent hover:underline mt-1 inline-block">
    Continue with GitHub
  </button>
)}
{error === 'This account uses GitHub to sign in.' && !githubEnabled && (
  <p className="text-xs text-content-tertiary mt-1">
    GitHub login is not configured in this environment. Contact your admin.
  </p>
)}
{error === 'Invalid email or password' && (
  <div className="flex gap-3 mt-1">
    <Link href="/forgot-password" className="text-xs text-accent hover:underline">
      Forgot password?
    </Link>
    {githubEnabled && (
      <button onClick={handleGitHubLogin} className="text-xs text-accent hover:underline">
        Try GitHub login
      </button>
    )}
  </div>
)}
```

The `Suspense` wrapper stays in the Server Component page file (wrapping `<LoginForm>`).

#### 2. Refactor signup page — same Server Component wrapper pattern
**File**: `apps/web/src/app/(auth)/signup/page.tsx`
**Changes**: Same split — Server Component page with `<Suspense>` boundary passes `githubEnabled` prop to a client `SignupForm` component at `apps/web/src/app/(auth)/signup/_components/signup-form.tsx`. The `SignupForm` also uses `useSearchParams()`, so `<Suspense>` is required here too.

Include the GitHub explanatory text inside the conditional so it's not orphaned when GitHub is hidden:
```typescript
{githubEnabled && (
  <>
    <button ...>Continue with GitHub</button>
    <p className="text-2xs text-content-tertiary text-center mb-6">
      Read-only access. We never push code or modify your repos.
    </p>
    <div className="flex items-center gap-3 mb-6" role="separator" aria-orientation="horizontal">
      ...
    </div>
  </>
)}
```

#### 3. Gate GitHub hint text on forgot-password page
**File**: `apps/web/src/app/(auth)/forgot-password/page.tsx`
**Changes**: The forgot-password page shows a GitHub hint after 12 seconds (line 253-254): "If you signed up with GitHub, no password reset is needed. Sign in with GitHub." When GitHub OAuth is disabled, this text references a sign-in method that doesn't exist in the current environment.

Refactor the forgot-password page using the same Server Component wrapper pattern as login/signup. The page becomes a Server Component that passes `githubEnabled` to the client form:

```typescript
import { Suspense } from 'react';
import { isGitHubOAuthConfigured } from '@/env';
import { ForgotPasswordForm } from './_components/forgot-password-form';

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={
      <div className="animate-pulse text-sm text-content-tertiary">Loading...</div>
    }>
      <ForgotPasswordForm githubEnabled={isGitHubOAuthConfigured()} />
    </Suspense>
  );
}
```

**Note:** The forgot-password page does NOT use `useSearchParams()`, so `<Suspense>` is technically not required here. However, wrapping in Suspense for consistency with the other auth pages is acceptable. If preferred, omit it.

In the client `ForgotPasswordForm`, wrap the GitHub hint (line 253-254) in a conditional:
```typescript
{githubEnabled && (
  <p className="...">If you signed up with GitHub, no password reset is needed.{' '}
    <Link href="/login">Sign in with GitHub</Link>
  </p>
)}
```

#### 4. Clear token from URL on reset-password page — after successful reset only
**File**: `apps/web/src/app/(auth)/reset-password/page.tsx`
**Changes**:

**Critical:** `useSearchParams()` returns a reactive object tied to the URL, not a snapshot. Calling `replaceState` to remove `?token=` would cause subsequent re-renders to read `null` from `searchParams.get('token')`. In React Strict Mode (dev), the double-mount would immediately break the flow. Additionally, clearing on mount means a user who gets a network error cannot refresh to retry — the token is gone.

**Fix:** Capture the token in a `useRef` on first render (survives re-renders and URL changes). Clear the URL only after successful password reset.

**Note:** `useRef` is already imported on line 3 of this file (`import { Suspense, useState, useEffect, useRef } from 'react'`), so no new import is needed.

Replace the token reading (line 38):
```typescript
// Before:
const token = searchParams.get('token');

// After:
const tokenRef = useRef(searchParams.get('token'));
const token = tokenRef.current;
```

Add a `useEffect` that clears the URL only after success:
```typescript
useEffect(() => {
  if (success && typeof window !== 'undefined') {
    const url = new URL(window.location.href);
    url.searchParams.delete('token');
    window.history.replaceState({}, '', url.toString());
  }
}, [success]);
```

Update the form submission (line 134) to use `tokenRef.current`:
```typescript
body: JSON.stringify({ token: tokenRef.current, password }),
```

**Why post-success clearing:** The token is single-use on the server side (marked `used: true` after reset). Clearing it from the URL pre-submission provides no security benefit over post-submission clearing, but breaks refresh/retry. Clearing post-success removes it from browser history at the exact moment it becomes useless.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles without errors
- [ ] `apps/web/src/app/(auth)/login/page.tsx` is a Server Component (no `'use client'` directive)
- [ ] `apps/web/src/app/(auth)/login/_components/login-form.tsx` is a Client Component with `githubEnabled` prop
- [ ] Same structure for signup page
- [ ] No references to "org SSO policies" remain in login form
- [ ] No `/api/auth/config` endpoint exists (Server Component approach replaces it)
- [ ] `role="separator"` present on "or" divider elements

#### Manual Verification:
- [ ] With GitHub OAuth env vars unset: login page shows only email/password form, no GitHub button, no "or" divider, no layout shift
- [ ] With GitHub OAuth env vars set: login page shows GitHub button immediately (no flash/delay)
- [ ] Same behavior on signup page
- [ ] Forgot-password page: no GitHub hint text when OAuth is disabled; hint appears normally when OAuth is enabled
- [ ] Signup page: no orphan "Read-only access" text when GitHub is hidden
- [ ] A GitHub-only account with GitHub disabled shows "GitHub login is not configured" message (not a broken button)
- [ ] Visit `/reset-password?token=abc123`, submit with valid password → URL clears to `/reset-password` after success
- [ ] Visit `/reset-password?token=abc123`, get a network error → refresh the page → token is still in URL, can retry
- [ ] React Strict Mode double-mount does not break the reset flow (token captured in ref)

---

## Phase 5: Wire Env Validation Into All Consumers

### Overview
Replace all remaining raw `process.env` access in the web app's auth-related code with imports from `@/env`. This ensures every env var access is typed and validated at startup. Also includes the unsubscribe page which uses the same `NEXT_PUBLIC_API_URL` fallback pattern.

### Implementation:

#### 1. Update `apps/web/src/lib/auth.ts`
**File**: `apps/web/src/lib/auth.ts`
**Changes**:

**Important — import order:** The `env` import MUST come before the `authOptions` const definition. Since `authOptions` is a module-level const and `isGitHubOAuthConfigured()` reads from the already-validated `env` object, the env module must be evaluated first. Place the import at the top of the file, before other imports:

```typescript
import { env, isGitHubOAuthConfigured } from '@/env';
```

Replace GitHub provider (lines 163-166):
```typescript
// Before:
GitHubProvider({
  clientId: process.env.GITHUB_CLIENT_ID ?? '',
  clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
}),

// After — conditionally include the provider:
...(isGitHubOAuthConfigured()
  ? [GitHubProvider({
      clientId: env.GITHUB_CLIENT_ID!,
      clientSecret: env.GITHUB_CLIENT_SECRET!,
    })]
  : []),
```

Replace NEXTAUTH_SECRET usage (line 223):
```typescript
// Before:
process.env.NEXTAUTH_SECRET!,
// After:
env.NEXTAUTH_SECRET,
```

Replace secret (line 233):
```typescript
// Before:
secret: process.env.NEXTAUTH_SECRET,
// After:
secret: env.NEXTAUTH_SECRET,
```

#### 2. Update `apps/web/src/middleware.ts`
**File**: `apps/web/src/middleware.ts`
**Changes**:

Next.js middleware runs in the Edge runtime. While `@t3-oss/env-nextjs` uses pure JavaScript (no Node APIs), Edge runtime bundles modules differently and the env validation may not run in the same process. The safe approach: keep `process.env.NEXTAUTH_SECRET` in middleware with a comment explaining it's validated at startup by `env.ts`.

```typescript
// NEXTAUTH_SECRET is validated at startup by src/env.ts — guaranteed to be present
const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });
```

This is the conservative approach used by T3 projects. Do NOT import `env.ts` in middleware.

#### 3. Update `apps/web/src/lib/api-client.ts`
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: This file runs client-side and uses `NEXT_PUBLIC_API_URL`.

```typescript
// Before:
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

// After:
import { env } from '@/env';
const API_URL = env.NEXT_PUBLIC_API_URL;
```

The `localhost:3001` fallback is removed because `NEXT_PUBLIC_API_URL` is now required by env validation. The `.env.example` provides `http://localhost:3001` as the default value, so developers who copy the example will have it set.

#### 4. Update `apps/web/src/app/unsubscribe/[token]/page.tsx`
**File**: `apps/web/src/app/unsubscribe/[token]/page.tsx`
**Changes**: This file uses the same `process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'` fallback pattern.

```typescript
// Before:
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

// After:
import { env } from '@/env';
const API_URL = env.NEXT_PUBLIC_API_URL;
```

### Success Criteria:

#### Automated Verification:
- [ ] `grep -rn "process\.env\." apps/web/src/lib/auth.ts apps/web/src/app/api/auth/forgot-password/route.ts apps/web/src/lib/api-client.ts apps/web/src/app/unsubscribe/` — zero results
- [ ] `grep -rn "process\.env\." apps/web/src/middleware.ts` — only `NEXTAUTH_SECRET` (with explanatory comment)
- [ ] Note: `price-ids.ts` still uses raw `process.env.NEXT_PUBLIC_STRIPE_*` — this is intentional (Stripe vars are optional, billing degrades gracefully). The grep targets above are scoped to auth-related files only
- [ ] TypeScript compiles without errors
- [ ] Lint passes

#### Manual Verification:
- [ ] Start dev server with all env vars set — app works normally
- [ ] GitHub login works when credentials are configured
- [ ] GitHub login button is absent when credentials are not configured
- [ ] Email/password login works
- [ ] Password reset flow works end-to-end
- [ ] Unsubscribe page works correctly

---

## Phase 6: Tests

### Overview
Add tests for the env validation module. Verify the Vitest configuration supports the test file location.

### Tests (write alongside implementation -- TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

**Pre-step (mandatory)**: The existing vitest config at `apps/web/vitest.config.ts` has NO `resolve.alias` and NO `include` patterns. Existing test files in this project use **co-located** convention (e.g., `src/lib/api-error.test.ts`). Two required changes before writing tests:

1. **Add path alias** to `vitest.config.ts`:
```typescript
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    passWithNoTests: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
});
```

2. **Place test file co-located** at `apps/web/src/env.test.ts` (not `src/__tests__/env.test.ts`) to match project convention.

#### Unit Tests:

**File**: `apps/web/src/env.test.ts` (new file — co-located per project convention)

**env validation — required vars:**
- throws with formatted `[TinyOps]` message when `NEXTAUTH_SECRET` is missing
- throws with formatted message when `NEXTAUTH_URL` is missing
- throws when `NEXTAUTH_URL` is not a valid URL (e.g., `not-a-url`)
- error message includes "Copy apps/web/.env.example" guidance text
- succeeds when only required vars are set (no GitHub, no Stripe)
- succeeds when all vars are set

**env validation — empty string handling:**
- `NEXTAUTH_SECRET=` (empty string) is treated as missing (emptyStringAsUndefined)
- `GITHUB_CLIENT_ID=` (empty string) is treated as unset — app starts normally

**isGitHubOAuthConfigured():**
- returns `false` when both GitHub vars are undefined
- returns `true` when both GitHub vars are non-empty strings
- returns `false` when both GitHub vars are empty strings

**paired validation:**
- throws when `GITHUB_CLIENT_ID` is set without `GITHUB_CLIENT_SECRET`
- throws when `GITHUB_CLIENT_SECRET` is set without `GITHUB_CLIENT_ID`
- error message mentions GitHub OAuth App creation URL

**skipValidation:**
- does not throw when `SKIP_ENV_VALIDATION=true` even if required vars are missing

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web test` passes — all new tests green
- [ ] `pnpm --filter @tinyops/web exec tsc --noEmit` passes
- [ ] `pnpm --filter @tinyops/web lint` passes

#### Manual Verification:
- [ ] Test output shows descriptive test names matching the specs above

---

## Testing Strategy

Tests are integrated into Phase 6 and follow TDD — write tests first for the env validation module (pure logic, easy to unit test), then verify they pass after implementation.

Existing auth UI tests (if any) should continue to pass. The login/signup page refactoring (splitting into Server Component + Client Component) preserves the same rendered output — the client form component receives `githubEnabled` as a prop instead of fetching it.

## Performance Considerations

- `@t3-oss/env-nextjs` validates at module import time, not per-request. Zero runtime overhead.
- Server Component wrapper passes `githubEnabled` as a prop at render time — no client-side fetch, no loading state, no layout shift, no CLS. This is strictly better than the API endpoint approach.
- `window.history.replaceState` is synchronous and instant — no performance impact.
- `isGitHubOAuthConfigured()` is a simple boolean check on already-validated env vars — trivial cost.

## Migration Notes

- **Breaking change for existing contributors**: After this ships, `NEXTAUTH_SECRET` and `NEXTAUTH_URL` are required at startup. Existing contributors who `git pull` and run `pnpm dev` will see a clear `[TinyOps]` error message telling them to copy values from `.env.example`. The PR description MUST include a migration note: "Starting with this commit, `NEXTAUTH_SECRET` and `NEXTAUTH_URL` are required. If your app fails to start after pulling, copy the new values from `.env.example` to your `.env.local`."
- **Existing `.env.local` files**: Most developers already have these vars set (they were needed at runtime). The change makes their absence a startup error instead of a silent runtime failure.
- **CI/CD**: Set `SKIP_ENV_VALIDATION=true` in CI environments that don't have all env vars. This is documented in `.env.example` (Phase 1) under the Advanced section.
- **Edge runtime**: Middleware keeps `process.env.NEXTAUTH_SECRET` (not `env.NEXTAUTH_SECRET`). This is the standard T3 approach. Startup validation guarantees the var is present.
- **Login/signup page structure**: The refactor from single client component to Server Component wrapper + Client form component is a file structure change. Any tests or imports referencing the old export path will need updating.

## Files Changed Summary

| File | Action | Phase |
|------|--------|-------|
| `apps/web/.env.example` | Rewrite | 1 |
| `apps/web/package.json` | Add deps | 2 |
| `apps/web/src/env.ts` | New file | 2 |
| `apps/web/src/app/api/auth/forgot-password/route.ts` | Modify (3 lines + import) | 3 |
| `apps/web/src/app/(auth)/login/page.tsx` | Rewrite as Server Component wrapper | 4 |
| `apps/web/src/app/(auth)/login/_components/login-form.tsx` | New file (extracted client form) | 4 |
| `apps/web/src/app/(auth)/signup/page.tsx` | Rewrite as Server Component wrapper | 4 |
| `apps/web/src/app/(auth)/signup/_components/signup-form.tsx` | New file (extracted client form) | 4 |
| `apps/web/src/app/(auth)/forgot-password/page.tsx` | Rewrite as Server Component wrapper | 4 |
| `apps/web/src/app/(auth)/forgot-password/_components/forgot-password-form.tsx` | New file (extracted client form) | 4 |
| `apps/web/src/app/(auth)/reset-password/page.tsx` | Modify (useRef + post-success replaceState) | 4 |
| `apps/web/src/lib/auth.ts` | Modify (import env, conditional GitHub provider) | 5 |
| `apps/web/src/middleware.ts` | Add comment only (keep process.env for Edge) | 5 |
| `apps/web/src/lib/api-client.ts` | Modify (1 line — import from env) | 5 |
| `apps/web/src/app/unsubscribe/[token]/page.tsx` | Modify (1 line — import from env) | 5 |
| `apps/web/vitest.config.ts` | Modify (add resolve.alias) | 6 |
| `apps/web/src/env.test.ts` | New file (co-located) | 6 |

## Review Findings Addressed

All findings from the senior, consumer, UX, and validation reviews have been incorporated:

| Finding | Source | Resolution |
|---------|--------|------------|
| Token clearing breaks on React Strict Mode double-mount | Senior (BLOCKER), UX (HIGH), Validation (HIGH) | Use `useRef` to capture token; clear URL post-success only |
| Layout shift when GitHub button appears/disappears | UX (BLOCKER), Senior (WARNING) | Server Component wrapper passes prop — zero layout shift |
| `/api/auth/config` endpoint is unnecessary architecture | Senior (WARNING), UX (HIGH), Consumer (HIGH) | Replaced with Server Component wrapper — no API endpoint |
| Missing fetch error/timeout handling for config | UX (HIGH), Consumer (MEDIUM) | Eliminated — Server Component has no fetch |
| Zod validation error output not developer-friendly | Consumer (HIGH) | Custom `onValidationError` formatter with `[TinyOps]` prefix |
| No guidance for full-stack local environment | Consumer (BLOCKER) | `.env.example` header references `apps/api/.env.example` and startup commands |
| Breaking change with no warning for returning contributors | Consumer (BLOCKER) | Migration notes section + PR description requirement |
| Unsubscribe page not included in consumer wiring | Senior (WARNING), Validation (MEDIUM) | Added to Phase 5 as step 4 |
| `NEXTAUTH_SECRET` min-length 32 may reject valid keys | Senior (WARNING), Validation (MEDIUM) | Changed to `.min(1)` — validate presence, not string length |
| GitHub button shown while fetch in-flight, hidden after failure | Senior (WARNING) | Eliminated — Server Component has no loading state |
| No `SKIP_ENV_VALIDATION` in `.env.example` | Senior (NIT), Consumer (MEDIUM) | Added to `.env.example` Advanced section (commented out) |
| Edge runtime concern left as TBD | Senior (NIT), Validation (LOW) | Committed to keep `process.env` in middleware (standard T3 approach) |
| Inconsistent error recovery when GitHub is disabled | UX (MEDIUM) | Error actions gated behind `githubEnabled` prop; GitHub-only accounts show "not configured" message |
| Missing caching on config endpoint | UX (MEDIUM) | Eliminated — no endpoint |
| Orphan explanatory text on signup page | UX (LOW) | Included in `githubEnabled` conditional block |
| `isGitHubOAuthConfigured()` passes on empty strings | Senior (NIT), Validation (LOW) | Added `.min(1)` to optional GitHub vars + `emptyStringAsUndefined: true` |
| Test file location convention not verified | Senior (NIT) | Added pre-step to check vitest config |
| `/api/auth/config` enables provider enumeration | Validation (MEDIUM) | Eliminated — no endpoint |
| Removing `NEXT_PUBLIC_API_URL` fallback friction | Validation (MEDIUM) | `.env.example` provides default value; acknowledged in migration notes |
| `auth.ts` import order matters for conditional spread | Validation (MEDIUM) | Documented in Phase 5 step 1 |
| In-memory rate limit Map not migrated to Redis | Validation (LOW) | Documented in "What We're NOT Doing" — pre-existing, not introduced by this plan |
| `role="separator"` missing on "or" divider | UX accessibility gap | Added to divider elements |
| No startup summary log | Consumer (LOW) | Deferred — custom formatter addresses the failure case; success case is silence (standard) |
| No IDE autocomplete for `.env.local` | Consumer (LOW) | Acknowledged as known limitation of T3 Env approach |
| No `pnpm dev` command documented | Consumer (LOW) | Added to `.env.example` quick start header |
| `onValidationError` receives `StandardSchemaV1.Issue[]` not `z.ZodError` | Validation L2 (BLOCKER) | Fixed callback signature to accept `readonly { message, path? }[]` with `path` guard |
| Login page code snippet missing `<Suspense>` boundary | Validation L2 (WARNING) | Added `<Suspense>` to both login and signup Server Component wrappers |
| Vitest config lacks path alias for `@/` imports | Senior L2 (WARNING) | Added pre-step to Phase 6 to verify/add `resolve.alias` |
| `price-ids.ts` still uses raw `process.env` | Senior L2 (NIT) | Documented as intentional exclusion in Phase 5 success criteria |
| Unsubscribe page middleware coverage | Senior L2 (NIT) | Pre-existing issue, not introduced by this plan; noted for implementation verification |
| `onValidationError` path type too narrow for `strict: true` | Validation L3 (WARNING) | Changed to `StandardSchemaV1.Issue[]` import from `@t3-oss/env-core`; path mapping handles `PathSegment` objects |
| `@t3-oss/env-core` not listed as explicit dependency | Validation L3 (NIT) | Added to install command — required for `StandardSchemaV1` type import under pnpm strict hoisting |
| Forgot-password GitHub hint text not gated | Audit (GAP) | Added Phase 4 step 3 — Server Component wrapper + conditional GitHub hint |
| Vitest `resolve.alias` must be mandatory, not optional | Audit (GAP) | Phase 6 pre-step now mandatory with exact config to add |
| Test file should be co-located per project convention | Audit (WARNING) | Changed from `src/__tests__/env.test.ts` to `src/env.test.ts` |
| `useRef` already imported in reset-password | Audit (WARNING) | Added note in Phase 4 step 4 |
| Form submission line reference off-by-one | Audit (NIT) | Corrected from "line 135" to "line 134" |

## References

- Original issue: [#256](https://github.com/Okekejr/tinyops/issues/256)
- Business review: Score 7/10 — do it, tiny effort, eliminates recurring friction
- UX review: Inspired by T3 Env, Clerk, Supabase, Vercel patterns
- Consumer review: "Not without frustration" — 30-60 min wasted per new contributor
- Senior review: MEDIUM-HIGH confidence, token clearing was highest-risk area
- Validation review: Confirmed `useSearchParams` reactivity bug, Edge runtime decision
- API env example (reference standard): `apps/api/.env.example`
- T3 Env docs: https://env.t3.gg
