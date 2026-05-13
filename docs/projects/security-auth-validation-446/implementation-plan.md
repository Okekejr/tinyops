## AI Context Summary

- **Purpose**: Fix security and validation gaps in auth flows, token handling, and session performance
- **Use When**: Implementing issue #446 — security hardening of frontend auth, credential inputs, and API client
- **Key Components**: login-form, profile-tab, quick-start-flow, pack-onboarding, connection-wizard, api-client, onboarding-persistence, invite page
- **Critical Dependencies**: auth-constants.ts (password rules), NextAuth getSession(), Next.js metadata API
- **Common Patterns**: Shared validation component (replicate signup-form pattern), URL sanitization utility, module-level caching
- **Related Files**: apps/web/src/lib/auth-constants.ts, apps/web/src/app/(auth)/signup/_components/signup-form.tsx

# Security and Validation Gaps in Auth Flows — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for sanitize-callback-url utility and onboarding-persistence filter (Phase 3, Phase 5)

## Overview

Fix 7 security and validation gaps found in the frontend deep audit. These range from credential leakage risks (token autofill, referrer headers) to UX friction (password validation mismatch) to performance waste (redundant session fetches). Total effort: ~3 hours.

## Current State Analysis

### Key Discoveries:

- **Signup form** (`signup-form.tsx:31-36`) already implements a proper 4-rule password checklist with animated bars — this is the gold standard pattern to replicate
- **Profile tab** (`profile-tab.tsx:62-71`) uses a different, weaker `getPasswordStrength` function that scores generically without enforcing server rules
- **auth-constants.ts** exports `validatePassword()` with 4 rules: min 8 chars, digit, uppercase, special char — but profile-tab doesn't use it
- **Token inputs** across 3 files use `type="password"` but zero `autoComplete` attributes
- **api-client.ts:37** calls `getSession()` at the top of every `request<T>()` — no caching whatsoever
- **invite/[token]/page.tsx:42** places `<meta name="referrer">` inside the component body `<div>` (sibling of `<motion.div>`) — not in `<head>`, so ineffective in some browsers
- **onboarding-persistence.ts** has a security comment (line 1-2) but `saveOnboardingProgress` accepts any `Record<string, unknown>` without filtering
- **Callback URL** validation in both `login-form.tsx:27` and `middleware.ts:32-36` uses the same incomplete check

## What We're NOT Doing

- Server-side password schema changes (auth-schema.ts already validates correctly via auth-constants.ts)
- Redesigning the login/signup UI layout
- Adding password managers integration (just preventing unwanted autofill on token fields)
- Implementing full OAuth token rotation
- Adding CAPTCHA or additional auth factors

## Implementation Approach

Seven surgical fixes grouped into 5 phases by dependency order. Phase 1 creates shared utilities (no UI changes). Phase 2 applies the shared password component. Phase 3 fixes security attributes on token inputs. Phase 4 handles the session cache. Phase 5 addresses the remaining security fixes (referrer, persistence, callback URL).

---

## Phase 1: Shared Utilities

### Overview
Create the reusable `PasswordStrength` component and `sanitizeCallbackUrl` utility that other phases depend on.

### Implementation:

#### 1a. Export PASSWORD_MAX_LENGTH from auth-constants
**File**: `apps/web/src/lib/auth-constants.ts`
**Changes**: Add `PASSWORD_MAX_LENGTH` export so both client and server share the same constant

```tsx
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
```

#### 1b. Shared Password Strength Component
**File**: `apps/web/src/components/ui/password-strength.tsx` (NEW)
**Purpose**: Single source of truth for password validation UI, matching server rules exactly

```tsx
'use client';

import { cn } from '@/lib/utils';
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from '@/lib/auth-constants';
import { Check } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';

interface PasswordStrengthProps {
  password: string;
  className?: string;
}

interface PasswordRule {
  label: string;
  test: (pw: string) => boolean;
}

const RULES: PasswordRule[] = [
  { label: '8-72 characters', test: (pw) => pw.length >= PASSWORD_MIN_LENGTH && pw.length <= PASSWORD_MAX_LENGTH },
  { label: 'Uppercase', test: (pw) => /[A-Z]/.test(pw) },
  { label: 'Number', test: (pw) => /\d/.test(pw) },
  { label: 'Special character', test: (pw) => /[^A-Za-z0-9]/.test(pw) },
];

export function PasswordStrength({ password, className }: PasswordStrengthProps) {
  const prefersReducedMotion = useReducedMotion();

  if (!password) return null;

  const checks = RULES.map((rule) => ({ label: rule.label, met: rule.test(password) }));
  const metCount = checks.filter((c) => c.met).length;

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
      className={cn('pt-2 overflow-hidden', className)}
    >
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {metCount} of {checks.length} password requirements met
      </span>
      <div className="flex items-center gap-1">
        {checks.map((check, i) => (
          <div
            key={i}
            className={cn(
              'h-1 flex-1 rounded-full transition-colors',
              check.met ? 'bg-accent' : 'bg-edge',
            )}
            style={{ transitionDelay: `${i * 50}ms`, transitionDuration: '200ms' }}
          />
        ))}
        <span className="text-2xs text-content-tertiary ml-2 tabular-nums">
          {metCount}/{checks.length}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2" role="group" aria-label="Password requirements">
        {checks.map((check) => (
          <span
            key={check.label}
            className={cn(
              'text-2xs flex items-center gap-1 transition-colors',
              check.met ? 'text-content-secondary' : 'text-content-tertiary/50',
            )}
            aria-label={`${check.label}, ${check.met ? 'met' : 'not met'}`}
          >
            <Check className={cn('h-2.5 w-2.5', check.met ? 'text-accent' : 'text-content-tertiary/30')} />
            {check.label}
          </span>
        ))}
      </div>
    </motion.div>
  );
}

export function isPasswordValid(password: string): boolean {
  return RULES.every((rule) => rule.test(password));
}
```

**Design decisions addressing review findings:**
- Uses `Check` icon for both met/unmet states (dimmed vs accent) — matches signup-form.tsx pattern exactly
- No `exit` animation — avoids requiring `AnimatePresence` wrapper at consumer sites; snap-out on clear is acceptable for a dev tool
- `useReducedMotion` hook respects `prefers-reduced-motion` OS setting (matches existing codebase pattern in profile-tab.tsx:261)
- `aria-live="polite"` region announces requirement count changes to screen readers (WCAG 4.1.3)
- `role="group"` with `aria-label` on checklist container for semantic grouping
- Per-rule `aria-label` includes state for assistive technology
- Staggered bar fill transitions (50ms delay per bar) for subtle cascading effect
- Typed as `PasswordRule[]` (not `as const`) — avoids TypeScript error with function values in const assertions
- `PASSWORD_MAX_LENGTH` imported from shared `auth-constants.ts` — single source of truth
- Label reads "8-72 characters" (not "8+") so the upper bound is visible to users

#### 2. Callback URL Sanitizer
**File**: `apps/web/src/lib/sanitize-callback-url.ts` (NEW)
**Purpose**: Comprehensive callback URL validation replacing inline checks

```tsx
const SAFE_PATH = /^\/[a-zA-Z0-9\-._~:/?#[\]@!$&'()*+,;=%]*$/;

export function sanitizeCallbackUrl(raw: string | null | undefined): string {
  const fallback = '/dashboard';
  if (!raw) return fallback;

  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;

  if (raw.includes('\\')) return fallback;

  try {
    const decoded = decodeURIComponent(raw);
    if (!decoded.startsWith('/') || decoded.startsWith('//')) return fallback;
    if (decoded.includes('\\')) return fallback;
    if (/[\r\n]/.test(decoded)) return fallback;
  } catch {
    return fallback;
  }

  if (!SAFE_PATH.test(raw)) return fallback;

  const lower = raw.toLowerCase();
  if (
    lower.includes('javascript:') ||
    lower.includes('data:') ||
    lower.includes('vbscript:')
  ) {
    return fallback;
  }

  return raw;
}
```

Rejects: backslash paths (`/\evil.com`), encoded double slashes, CRLF injection, dangerous protocols, non-safe characters. Falls back to `/dashboard`.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/web/src/lib/__tests__/sanitize-callback-url.test.ts` (NEW)

- `sanitizeCallbackUrl`: valid relative paths pass through unchanged
- `sanitizeCallbackUrl`: `null`/`undefined`/empty string returns `/dashboard`
- `sanitizeCallbackUrl`: absolute URLs return `/dashboard`
- `sanitizeCallbackUrl`: protocol-relative `//evil.com` returns `/dashboard`
- `sanitizeCallbackUrl`: backslash paths `/\evil.com` returns `/dashboard`
- `sanitizeCallbackUrl`: encoded double slash `/%2F/evil.com` returns `/dashboard`
- `sanitizeCallbackUrl`: CRLF injection `/%0d%0a` returns `/dashboard`
- `sanitizeCallbackUrl`: `javascript:` protocol returns `/dashboard`
- `sanitizeCallbackUrl`: `data:` protocol returns `/dashboard`
- `sanitizeCallbackUrl`: paths with `@` are allowed (valid for route params)
- `sanitizeCallbackUrl`: deeply nested valid paths pass (`/org/settings/billing`)
- `sanitizeCallbackUrl`: query params preserved (`/dashboard?tab=rules`)

### Success Criteria:

#### Automated Verification:
- [ ] `password-strength.tsx` compiles with no TypeScript errors
- [ ] `sanitize-callback-url.ts` compiles with no TypeScript errors
- [ ] All sanitize-callback-url tests pass
- [ ] `isPasswordValid` returns false for passwords missing any rule
- [ ] `isPasswordValid` returns true only when all 4 rules are met

#### Manual Verification:
- [ ] N/A for this phase — components are tested in Phase 2

---

## Phase 2: Password Validation Alignment

### Overview
Replace the weak `getPasswordStrength` function in profile-tab with the shared `PasswordStrength` component. Add `maxLength` to password inputs.

### Implementation:

#### 1. Profile Tab — Replace Strength Meter
**File**: `apps/web/src/components/settings/profile-tab.tsx`
**Changes**: Remove `getPasswordStrength` function, import shared component, replace strength meter JSX, update validation logic, add show/hide toggle, add contextual helper text

**Remove** (lines 62-71):
```tsx
// DELETE: getPasswordStrength function
```

**Remove** (line 73 — the passwordStrength variable):
```tsx
// DELETE: const passwordStrength = getPasswordStrength(newPassword);
```

**Add imports**:
```tsx
import { PasswordStrength, isPasswordValid } from '@/components/ui/password-strength';
import { Eye, EyeOff } from 'lucide-react';
```

**Add state for password visibility** (near existing state declarations):
```tsx
const [showNewPassword, setShowNewPassword] = useState(false);
```

**Replace strength meter JSX** (lines 298-324) with:
```tsx
<PasswordStrength password={newPassword} />
{newPassword.length > 0 && !isPasswordValid(newPassword) && (
  <p className="text-2xs text-content-tertiary mt-1.5">
    Meet all requirements above to save your new password.
  </p>
)}
```

**Add show/hide toggle to New Password input** — match the pattern from login-form.tsx:158-165:
```tsx
<div className="relative">
  <input
    type={showNewPassword ? 'text' : 'password'}
    value={newPassword}
    onChange={(e) => setNewPassword(e.target.value)}
    maxLength={72}
    className="... pr-10 ..."
  />
  <button
    type="button"
    onClick={() => setShowNewPassword(!showNewPassword)}
    className="absolute right-3 top-1/2 -translate-y-1/2 text-content-tertiary hover:text-content-secondary transition-colors"
    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
  >
    {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
  </button>
</div>
```

**Update password validation** (around line 74-82) — replace the `passwordError` derivation:
```tsx
const passwordError = newPassword.length > 72
  ? 'Password must be 72 characters or fewer'
  : '';
```

**Update save button disabled condition** — the current `canSave` at line 81-82 is:
```tsx
const canSave = isDirty && !nameError && !passwordError && !confirmError
    && (!newPassword || (currentPassword.length > 0 && confirmPassword === newPassword));
```

Replace with (incorporating `isPasswordValid` as an additional gate):
```tsx
const canSave = isDirty && !nameError && !passwordError && !confirmError
    && (!newPassword || (isPasswordValid(newPassword) && currentPassword.length > 0 && confirmPassword === newPassword));
```

The key change: `!newPassword || (...)` — when `newPassword` is empty, the condition passes (user isn't changing password). When set, ALL of these must be true: passes validation rules, current password provided, and confirmation matches. This integrates cleanly with the existing logic and the remaining `passwordError` (which now only checks `> 72` chars as a separate string error for display purposes).

**Update success toast** — differentiate based on what was changed:
```tsx
// When both name and password changed:
toast.success('Password changed and name updated');
// When only password changed:
toast.success('Password changed successfully');
// When only name/other fields changed (keep existing pattern with Undo):
toast.success(`Name updated to ${result.name}`, { /* existing Undo action */ });
```

Implementation: check `payload.newPassword` and `payload.name` to select the message. When password is involved, prioritize the security confirmation (user needs assurance the sensitive action succeeded). The Undo affordance for name changes is only shown when password was NOT changed (Undo for a password change doesn't make sense).

**Add `maxLength={72}` to both password inputs** (new password and confirm password) in this file. Use 72 (the actual bcrypt limit) not 128.

#### 2. Login Form — No maxLength on login
**File**: `apps/web/src/app/(auth)/login/_components/login-form.tsx`
**Changes**: Do NOT add maxLength to the login form password input.

**Rationale**: The login form should be maximally permissive — the server is the source of truth for login validation. Adding `maxLength` to the login input would silently truncate pasted passwords from password managers without any visible feedback, causing mysterious login failures. The issue's concern about "100KB+ payloads" is mitigated by the server's own request body size limits (typically 1MB in Next.js). The signup/profile change forms enforce maxLength because they show real-time validation feedback; the login form has no such feedback loop.

#### 3. Signup Form — Add maxLength and align label
**File**: `apps/web/src/app/(auth)/signup/_components/signup-form.tsx`
**Changes**:
1. Add `maxLength={72}` to the password input (around line 161) to match profile-tab behavior and the PASSWORD_MAX_LENGTH constant.
2. Update the inline `passwordChecks` array label from `'8+ characters'` to `'8-72 characters'` to match the shared component and inform users of the upper bound.

```tsx
// Before:
{ label: '8+ characters', met: password.length >= PASSWORD_MIN_LENGTH },

// After:
{ label: '8-72 characters', met: password.length >= PASSWORD_MIN_LENGTH && password.length <= 72 },
```

Note: The signup form retains its inline `passwordChecks` array (not migrated to the shared `PasswordStrength` component) to avoid changing a working flow. The label alignment ensures consistency between signup and profile password UX. A future DRY refactor can migrate the signup form to use the shared component — that is out of scope for this security-focused issue.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `PasswordStrength` component renders nothing when password is empty
- `PasswordStrength` shows 0/4 met for empty-ish invalid password
- `PasswordStrength` shows 4/4 met for fully valid password
- `isPasswordValid("Abc!1234")` returns true
- `isPasswordValid("abcdefgh")` returns false (no uppercase, no digit, no special)
- `isPasswordValid("ABC!1")` returns false (too short)
- `isPasswordValid("A".repeat(73) + "!1")` returns false (too long)

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly
- [ ] Lint passes
- [ ] No unused imports (removed old strength function references)

#### Manual Verification:
- [ ] Profile tab shows 4-rule checklist when typing new password
- [ ] Each rule lights up individually as requirements are met
- [ ] "8-72 characters" rule shows unmet for passwords over 72 chars
- [ ] Save button stays disabled until all 4 rules pass
- [ ] Inline helper text appears: "Meet all requirements above to save your new password."
- [ ] Show/hide toggle on new password field works (Eye/EyeOff icon)
- [ ] Animated expand matches signup form behavior (respects reduced motion)
- [ ] Success toast says "Password changed successfully" (not generic "Profile updated")
- [ ] Verify "wrong current password" server error still displays inline below current password field
- [ ] Verify new password fields are NOT cleared on server error (state preserved for retry)
- [ ] Signup form enforces maxLength={72}

---

## Phase 3: Token Input Security

### Overview
Add `autoComplete="off"` and password manager exclusion attributes to all credential/token inputs across 3 files.

### Implementation:

#### 1. Quick Start Flow
**File**: `apps/web/src/components/onboarding/quick-start-flow.tsx`
**Changes**: Add security attributes to token input (around line 234-240)

Add these attributes to the `<input>`:
```tsx
<input
  type="password"
  placeholder="ghp_..."
  value={token}
  onChange={(e) => { setToken(e.target.value); setConnectError(''); }}
  autoComplete="off"
  data-1p-ignore
  data-lpignore="true"
  data-form-type="other"
  spellCheck={false}
  className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary font-mono placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
/>
```

Key additions:
- `autoComplete="off"` — primary browser signal
- `data-1p-ignore` — 1Password exclusion
- `data-lpignore="true"` — LastPass exclusion
- `data-form-type="other"` — Dashlane exclusion
- `spellCheck={false}` — prevent red squiggles on tokens
- `font-mono` on the input — tokens are code-like values; placeholder `ghp_...` is itself a code pattern so mono is semantically correct for both placeholder and value (no split `placeholder:font-sans` needed)

#### 2. Pack Onboarding
**File**: `apps/web/src/components/onboarding/pack-onboarding.tsx`
**Changes**: Same attributes on the token input (around line 437-443)

```tsx
<input
  type="password"
  placeholder={meta?.placeholder}
  value={token}
  onChange={(e) => setToken(e.target.value)}
  autoComplete="off"
  data-1p-ignore
  data-lpignore="true"
  data-form-type="other"
  spellCheck={false}
  className="w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary font-mono placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all"
/>
```

#### 3. Connection Wizard
**File**: `apps/web/src/components/integrations/connection-wizard.tsx`
**Changes**: Add attributes to dynamic field inputs (around line 149-162)

For credential fields (type === 'password'), add the security attributes:
```tsx
<input
  id={`wizard-${field.name}`}
  type={field.type ?? 'text'}
  placeholder={field.placeholder}
  value={values[field.name] ?? ''}
  onChange={(e) => {
    setValues({ ...values, [field.name]: e.target.value });
    setFieldErrors((prev) => { const next = { ...prev }; delete next[field.name]; return next; });
    setError('');
  }}
  autoComplete="off"
  data-1p-ignore
  data-lpignore="true"
  data-form-type="other"
  spellCheck={false}
  aria-invalid={!!fieldErrors[field.name]}
  aria-describedby={fieldErrors[field.name] ? `wizard-${field.name}-error` : undefined}
  className={cn(
    "w-full h-9 px-3 rounded-lg bg-surface-primary border border-edge text-sm text-content-primary placeholder:text-content-tertiary focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent/40 transition-all",
    field.type === 'password' && "font-mono"
  )}
/>
```

Note: `font-mono` is conditional on field type being `password` — text fields like "project name" stay in the default font.

### Tests (write alongside implementation — TDD):

No automated tests needed for attribute additions — these are declarative HTML attributes verified by browser behavior.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly
- [ ] Lint passes
- [ ] No regressions in existing component rendering

#### Manual Verification:
- [ ] Quick-start flow: browser does NOT offer to save the PAT
- [ ] Quick-start flow: 1Password overlay does NOT appear on token field
- [ ] Pack onboarding: same behavior
- [ ] Connection wizard: credential fields don't trigger autofill
- [ ] Token inputs display in monospace font (both placeholder and value)
- [ ] No visible layout shift when user starts typing in token field

---

## Phase 4: Session Caching

### Overview
Add a short-lived module-level session cache to `api-client.ts` to eliminate redundant `getSession()` calls on pages with multiple parallel API requests.

### Implementation:

#### 1. API Client Session Cache (with concurrent request deduplication)
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add session cache with 5-second TTL and pending-promise deduplication

**Add at module level** (before the `request` function, around line 35):
```tsx
const SESSION_CACHE_TTL_MS = 5_000;

type SessionResult = Awaited<ReturnType<typeof getSession>>;

let sessionCache: { session: SessionResult; expiresAt: number } | null = null;
let pendingSessionPromise: Promise<SessionResult> | null = null;

async function getCachedSession(): Promise<SessionResult> {
  if (sessionCache && Date.now() < sessionCache.expiresAt) {
    return sessionCache.session;
  }
  if (pendingSessionPromise) {
    return pendingSessionPromise;
  }
  pendingSessionPromise = getSession()
    .then((session) => {
      sessionCache = { session, expiresAt: Date.now() + SESSION_CACHE_TTL_MS };
      pendingSessionPromise = null;
      return session;
    })
    .catch((err) => {
      pendingSessionPromise = null;
      throw err;
    });
  return pendingSessionPromise;
}
```

**Key design: pending-promise deduplication** — When 5 parallel API calls fire on page load with an empty cache, the first call creates the promise and stores it in `pendingSessionPromise`. The other 4 calls see the pending promise and await it instead of starting their own `getSession()` fetch. This guarantees exactly 1 network request per burst, which is the stated goal ("Network tab shows 1 session fetch instead of 3-5").

The `.catch()` handler clears `pendingSessionPromise` on failure so that subsequent calls retry fresh rather than sharing a rejected promise.

**Replace in `request` function** (line 37):
```tsx
// Before:
const session = await getSession();

// After:
const session = await getCachedSession();
```

**Add cache invalidation export** (for use after login/logout/401):
```tsx
export function invalidateSessionCache() {
  sessionCache = null;
  pendingSessionPromise = null;
}
```

**Add NEW 401-specific branch in `request()` error handling** — The current `request()` function (lines 70-84) handles all `!res.ok` responses generically by throwing `ApiError`. There is NO existing 401-specific branch. Add a new conditional BEFORE the generic throw:
```tsx
// In the request() function, after checking !res.ok:
if (res.status === 401) {
  invalidateSessionCache();
}
// Then continue with existing generic error handling (throw ApiError)
```

This is NEW code inserted into the error path, not modification of existing 401 logic. The `ApiError` still propagates to callers as before — the only addition is clearing the session cache first.

**Also call on sign-out** — The following files call `signOut()` from `next-auth/react`:
- `apps/web/src/lib/handle-session-expired.ts` (line ~11)
- `apps/web/src/components/sidebar.tsx` (lines ~468, ~498)
- `apps/web/src/lib/error-toast.ts` (line ~40)

In each, add `invalidateSessionCache()` before the `signOut()` call:
```tsx
import { invalidateSessionCache } from '@/lib/api-client';
// ...
invalidateSessionCache();
await signOut({ callbackUrl: '/login' });
```

**Existing 401 behavior**: The current api-client throws an `ApiError` with status 401 via the generic `!res.ok` path. The global error boundary / connection listener pattern handles this by redirecting to `/login?callbackUrl=<current_path>`. This continues to work unchanged — the only difference is the cache is cleared so the next request after re-login gets a fresh session immediately.

**Design rationale**: 5-second TTL is short enough that session revocation is detected within seconds, but long enough to deduplicate burst requests on a single page load (which typically complete in <2 seconds). Module-level variable works because Next.js client components share a single JS context per browser tab.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/web/src/lib/__tests__/api-client-session-cache.test.ts` (NEW)

- `getCachedSession`: returns fresh session on first call
- `getCachedSession`: returns cached session on second call within TTL
- `getCachedSession`: fetches new session after TTL expires
- `getCachedSession`: concurrent calls share a single getSession() invocation (verify mock called once)
- `getCachedSession`: if getSession() throws, subsequent calls retry (pending promise cleared)
- `invalidateSessionCache`: forces next call to fetch fresh
- `invalidateSessionCache`: clears pending promise if one is in-flight

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly
- [ ] Existing API client tests still pass (if any)
- [ ] No circular dependency introduced
- [ ] New session cache tests pass

#### Manual Verification:
- [ ] Dashboard page: Network tab shows exactly 1 `/api/auth/session` fetch on page load (not 3-5)
- [ ] After logout + login: session is refreshed (not stale)
- [ ] After 5 seconds of inactivity: next API call fetches fresh session
- [ ] 401 response triggers immediate session refetch on next call
- [ ] Sign-out flow clears cache before redirect (no stale flash)

---

## Phase 5: Remaining Security Fixes

### Overview
Fix referrer meta tag placement, onboarding persistence sensitive key filter, and apply the callback URL sanitizer.

### Implementation:

#### 1. Referrer Meta Tag — Move to Metadata Export via Layout
**File**: `apps/web/src/app/invite/[token]/page.tsx`

This file is a client component (`'use client'`). Client components cannot use the `export const metadata` pattern. The correct approach is to create a sibling `layout.tsx` (Server Component) that exports metadata.

**Create**: `apps/web/src/app/invite/[token]/layout.tsx` (NEW)
```tsx
import type { Metadata } from 'next';

export const metadata: Metadata = {
  referrer: 'no-referrer',
};

export default function InviteLayout({ children }: { children: React.ReactNode }) {
  return children;
}
```

Note: `referrer` is a **first-class property** on Next.js `Metadata` type (not nested under `other`). This correctly renders `<meta name="referrer" content="no-referrer" />` in the document `<head>`.

**Important context**: An existing parent layout already exists at `apps/web/src/app/invite/layout.tsx` — it's a `'use client'` component wrapping children in `<SessionProvider>`. Since client component layouts cannot export `metadata`, we create this NEW nested Server Component layout at the `[token]` level. Next.js correctly composes nested layouts, and metadata exports from any Server Component layout in the hierarchy are merged into `<head>`. Do NOT add the metadata to the parent layout.

**Remove from page.tsx** (line 42):
```tsx
// DELETE: <meta name="referrer" content="no-referrer" />
```

This ensures the referrer policy is in the document `<head>` via Next.js metadata system, which works reliably across all browsers. The current placement (inside a `<div>` in the component body) is a sibling of the `<motion.div>`, not inside it, but either way it's in the document body where browsers may ignore it.

#### 2. Onboarding Persistence — Sensitive Key Filter
**File**: `apps/web/src/lib/onboarding-persistence.ts`
**Changes**: Add recursive key filtering before localStorage write

**Add constant** (after line 6):
```tsx
const SENSITIVE_KEY_PATTERN = /token|secret|password|credential|apikey|apiSecret/i;
```

Note: Uses whole-word-like terms that won't false-positive on common field names. Avoids bare `key` (would match `hotkey`, `keynote`) and bare `pat` (would match `path`, `pattern`). The terms `token`, `secret`, `password`, `credential`, `apikey`, `apiSecret` are specific enough to avoid accidental stripping while catching real credential field names.

**Add filter function** (after the constant) — recursive to handle nested objects:
```tsx
function stripSensitiveKeys(state: Record<string, unknown>): Record<string, unknown> {
  const filtered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(state)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) continue;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      filtered[k] = stripSensitiveKeys(v as Record<string, unknown>);
    } else {
      filtered[k] = v;
    }
  }
  return filtered;
}
```

This recursively filters nested objects (e.g., `{ github: { token: "ghp_..." } }` → `{ github: {} }`). Arrays are passed through unchanged since they don't have named keys. Depth is bounded by the nature of onboarding state (max 2-3 levels).

**Apply in `saveOnboardingProgress`** — where `flowState` is written into the progress object:
```tsx
// Before:
flowState,

// After:
flowState: stripSensitiveKeys(flowState),
```

**Note on user experience**: When a user refreshes mid-onboarding and the token field is restored as empty (because it was stripped from persistence), the quick-start-flow and pack-onboarding components already handle empty token state by showing the input field in its initial state. The token was never persisted before this fix either (it lives in component state, not flowState) — this filter is defense-in-depth for future code changes that might accidentally include tokens in flowState. No additional "re-enter your token" UI text is needed because the existing empty-state UX already works.

#### 3. Callback URL Sanitizer — Apply in Login Form
**File**: `apps/web/src/app/(auth)/login/_components/login-form.tsx`
**Changes**: Replace inline check (line 27) with utility

**Add import**:
```tsx
import { sanitizeCallbackUrl } from '@/lib/sanitize-callback-url';
```

**Replace line 27**:
```tsx
// Before:
const callbackUrl = rawCallbackUrl && rawCallbackUrl.startsWith('/') && !rawCallbackUrl.startsWith('//') ? rawCallbackUrl : '/dashboard';

// After:
const callbackUrl = sanitizeCallbackUrl(rawCallbackUrl);
```

#### 4. Callback URL Sanitizer — Apply in Middleware
**File**: `apps/web/src/middleware.ts`
**Changes**: Replace inline check (lines 32-36) with utility

**Add import**:
```tsx
import { sanitizeCallbackUrl } from '@/lib/sanitize-callback-url';
```

**Replace lines 31-36**:
```tsx
// Before:
const callbackUrl = request.nextUrl.searchParams.get('callbackUrl');
const isSafeCallback =
  callbackUrl &&
  callbackUrl.startsWith('/') &&
  !callbackUrl.startsWith('//') &&
  !AUTH_PAGES.has(callbackUrl);
return NextResponse.redirect(new URL(isSafeCallback ? callbackUrl : '/dashboard', request.url));

// After:
const rawCallbackUrl = request.nextUrl.searchParams.get('callbackUrl');
const callbackUrl = sanitizeCallbackUrl(rawCallbackUrl);
const safeCallback = !AUTH_PAGES.has(callbackUrl) ? callbackUrl : '/dashboard';
return NextResponse.redirect(new URL(safeCallback, request.url));
```

Note: The `AUTH_PAGES` check remains — `sanitizeCallbackUrl` doesn't know about auth page redirect loops. Pre-existing edge case: `AUTH_PAGES.has('/login?foo=bar')` returns false (Set contains `/login`, not the full string with params). This is a pre-existing gap in the original code, not a regression. A follow-up fix would be to check `new URL(callbackUrl, 'http://x').pathname` against AUTH_PAGES, but that is out of scope for this issue.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
**File**: `apps/web/src/lib/__tests__/onboarding-persistence.test.ts` (NEW or extend existing)

- `stripSensitiveKeys`: removes keys matching pattern (token, secret, apikey, password, credential)
- `stripSensitiveKeys`: preserves non-sensitive keys (repoName, threshold, channelName, path, hotkey)
- `stripSensitiveKeys`: case-insensitive matching (Token, SECRET, ApiKey)
- `stripSensitiveKeys`: does NOT match `path`, `pattern`, `hotkey` (no false positives on benign keys)
- `stripSensitiveKeys`: empty object returns empty object
- `stripSensitiveKeys`: recursively filters nested objects (`{ github: { token: "x" } }` → `{ github: {} }`)
- `stripSensitiveKeys`: arrays pass through unchanged
- `saveOnboardingProgress`: flowState with "githubToken" key → not persisted to localStorage

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly across all modified files
- [ ] Lint passes
- [ ] sanitize-callback-url tests pass (from Phase 1)
- [ ] onboarding-persistence filter tests pass
- [ ] Middleware still handles all auth redirect cases correctly

#### Manual Verification:
- [ ] Invite page: inspect document `<head>` — referrer meta tag is present
- [ ] Invite page: click external link — no token in Referer header (check network tab)
- [ ] Onboarding: add a "githubToken" key to flowState — verify it's stripped from localStorage
- [ ] Login: navigate to `/login?callbackUrl=/\evil.com` — redirects to `/dashboard` after login
- [ ] Login: navigate to `/login?callbackUrl=/dashboard` — works normally
- [ ] Login: navigate to `/login?callbackUrl=/%2F/evil.com` — redirects to `/dashboard`

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test File | Type |
|-------|-----------|------|
| 1 | `apps/web/src/lib/__tests__/sanitize-callback-url.test.ts` | Unit |
| 2 | Component behavior verified via manual testing (React component with Framer Motion) | Manual |
| 3 | Browser behavior (attribute verification) | Manual |
| 4 | `apps/web/src/lib/__tests__/api-client-session-cache.test.ts` | Unit |
| 5 | `apps/web/src/lib/__tests__/onboarding-persistence.test.ts` | Unit |

## Performance Considerations

- **Session cache (Phase 4)**: Eliminates 3-5 redundant network requests per page load via pending-promise deduplication. Concurrent burst requests share a single in-flight `getSession()` call. With 5s TTL, stale sessions are detected within one user interaction cycle. No memory leak risk — single cached object replaced on each fetch. Error handling clears the pending promise so failures don't block subsequent retries.
- **Password strength component (Phase 2)**: Regex evaluation on every keystroke is negligible (<1ms for 4 simple patterns). No debounce needed. Staggered bar transitions (50ms/bar) are purely CSS — no JS perf impact.
- **Callback URL sanitizer (Phase 5)**: Single `decodeURIComponent` + regex test per navigation — sub-millisecond cost.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations in this issue |
| QR-002: All queries must have limits | No | No queries in this issue |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB access |
| QR-005: Rate limiting fail closed | No | No rate limiting changes |
| QR-006: Dedup respects TTL | No | N/A |
| QR-007: Token format validation | No | We're fixing client-side token UX, not server validation |
| QR-008: Public endpoints rate limited | No | No new endpoints |
| QR-009: Fire-and-forget error logging | No | No async fire-and-forget |
| QR-010: Loops must have timeouts | No | No loops or waits |
| QR-011: DB commit before side-effects | No | No DB operations |
| QR-012: No hardcoded enum strings | Yes | Password rules imported from `auth-constants.ts`, not hardcoded |
| QR-013: Centralized config | Yes | Session cache TTL is a module constant (acceptable for client-side code with no env var) |
| QR-014: Distinct states | No | No status fields |
| QR-015: Bulk-load before loop | No | No loops |

## ESLint Rules Compliance (REQUIRED)

All changes are in `apps/web` (frontend). The custom ESLint rules apply to `apps/api` (backend). No backend code is modified.

Frontend standard ESLint rules apply:
- No unused variables
- No unused imports
- Proper React hooks usage (no new hooks added)
- All components properly typed

## Changelog

**Include entry:** Yes
**Reason:** Security fixes and performance improvement that users directly benefit from (faster pages, no credential leakage, better password UX)
**Category:** security
**Draft title:** "Auth security hardening and validation fixes"
**Draft summary:** "Fixed credential autofill prevention, aligned password validation rules, added session caching for faster page loads, and hardened callback URL sanitization."

## Migration Notes

No database migrations. No environment variable changes. No deployment configuration changes. All fixes are client-side code changes that take effect immediately on next deployment.

## References

- Original issue: GitHub #446
- Signup form pattern: `apps/web/src/app/(auth)/signup/_components/signup-form.tsx:31-36, 172-204`
- Server validation rules: `apps/web/src/lib/auth-constants.ts:3-17`
- Business review: estimated 3 hours, asymmetric ROI, fix before next enterprise demo
- UX review: replicate existing signup checklist, Linear-level restraint, no confetti
- Consumer review: token autofill is #1 trust-breaker, password mismatch is #2 friction source
