## AI Context Summary

- **Purpose**: Complete Phase 2 of Issue #38 — auth page craft improvements and landing page polish, incorporating all findings from business, UX, and consumer reviews
- **Use When**: Implementing auth and landing page changes for TinyOps Phase 2 redesign
- **Key Components**: Login page, Signup page, Marketing landing page, Shared auth layout, Mobile navigation, Forgot password flow, OG metadata, Terms/Privacy pages
- **Critical Dependencies**: NextAuth v4 (credentials + GitHub), Resend email API (for password reset), Drizzle ORM (password_reset_tokens table), Phase 1 design system (80+ tokens, 30 components)
- **Common Patterns**: Centered auth card (Linear/Vercel pattern), semantic design tokens, Framer Motion for state transitions, CVA button variants
- **Related Files**: `.context/business-review-issue-38-phase2-r2.md`, `.context/ux-review-issue-38-phase2-r2.md`, `.context/consumer-review-issue-38-phase2-r2.md`, `.context/brand-identity.md`
- **Review Resolution**: All findings from senior-review, consumer-review, and ux-review (Round 1) have been incorporated — see `.context/reviews/` for originals

# Issue #38 Phase 2: Auth + Landing Page Redesign — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing component tests in Phase 5 (password reset flow, mobile nav interaction, error states)

## Overview

Phase 2 transforms the auth and landing pages from "functional template" to "considered product" by fixing critical blockers (mobile nav, forgot password, broken CTAs), elevating craft details (branded OAuth, segmented password bar, enhanced errors), and tightening the landing page (icon consistency, social proof, accessibility). This is a **craft and completeness phase**, not a feature expansion — the architecture is sound, the execution detail needs work.

Three independent reviews converged on the same conclusions:
1. Do NOT implement split-layout auth — keep centered card (Linear/Vercel pattern)
2. Fix blockers before any visual polish
3. Cut animated backgrounds, interactive rule builder, shake animations, newsletter footer, and fabricated social proof

## Current State Analysis

### Auth Pages (`apps/web/src/app/login/page.tsx`, `apps/web/src/app/signup/page.tsx`)
- Centered card layout, Framer Motion entrance animation, GitHub OAuth + email/password
- Password strength: 4-item vertical checklist
- No shared auth layout (login + signup duplicate logo/container code)
- No forgot password flow — email users permanently locked out
- No GitHub OAuth loading state (no feedback on click)
- Error messages: plain `text-xs text-danger`, no icon, no role="alert"
- Terms of Service + Privacy Policy referenced on signup but pages don't exist
- Mail icon in email input adds visual noise + misaligns padding
- No htmlFor/id connection between labels and inputs

### Landing Page (`apps/web/src/app/(marketing)/page.tsx`)
- 485 lines, self-contained with inline nav + footer
- 7 sections: Hero, Problem, How It Works, Integrations, Examples, Pricing, FAQ
- Mobile nav broken: `hidden md:flex` on nav links with zero mobile fallback
- Dead footer links: Docs, GitHub, Twitter all point to `#`
- No OG meta tags — social sharing renders nothing
- Problem section uses emoji icons (render differently cross-OS)
- How It Works has oversized step numbers (`text-5xl`)
- Integrations use flex-wrap (uneven layout at certain viewports)
- Pricing CTAs are no-ops — buttons do nothing
- FAQ: single column, no grouping, no aria-expanded
- No skip-to-content link, no tab ARIA roles on example rules
- No product screenshot / dashboard image anywhere
- No social proof of any kind

### Root Layout (`apps/web/src/app/layout.tsx`)
- Basic metadata: title + description only
- No OG image, no twitter card, no structured data
- Geist Sans + Geist Mono fonts loaded

### Auth Backend (`apps/web/src/lib/auth.ts`)
- NextAuth v4 with JWT sessions
- CredentialsProvider: signup + login via `action` parameter
- GitHubProvider: auto-creates user + org on first OAuth login
- No password reset infrastructure (no tokens table, no reset endpoint)

### Database (`packages/db/src/schema/users.ts`)
- Users table: id, email, passwordHash, name, avatarUrl, githubId, createdAt, updatedAt
- No password_reset_tokens table exists
- Email integration exists via Resend API (`apps/api/src/modules/integrations/providers/email.provider.ts`)

## What We're NOT Doing

- Split-layout auth pages (all three reviews vetoed — consumer/B2C pattern, not developer tool)
- Animated hero backgrounds (particles, mesh, canvas) — explicitly banned by brand identity
- Interactive rule builder on landing page (<5% engagement, high complexity)
- Shake animation on errors (anti-brand, accessibility concern)
- Welcome/celebration animation after signup (user wants to start, not watch)
- Newsletter footer (zero audience for beta)
- Fabricated social proof ("Join 500+ teams" when 0 exist)
- Magic link authentication (adds email deliverability dependency)
- Light mode (deferred to Phase 4)
- Command palette, collapsible sidebar (Phase 3 — dashboard)

## Implementation Approach

6 phases, ordered by impact: blockers first, then auth craft, then landing page improvements. Each phase is independently deployable and testable.

**Estimated total: ~20-25 hours of implementation**

---

## Phase 1: Critical Blockers (Mobile Nav + Forgot Password + Pricing CTAs + OG Meta)

### Overview
Fix the 4 items that all three reviews flagged as blockers. Without these, the product cannot be launched to HN/Twitter — mobile users can't navigate, email users can be permanently locked out, pricing buttons do nothing, and social shares render blank.

### Implementation:

#### 1.1 Mobile Navigation — Slide-in Panel
**File**: `apps/web/src/app/(marketing)/page.tsx` (nav section, lines 450-472)
**Changes**: Add hamburger button visible below `md`, slide-in panel with AnimatePresence, backdrop, focus trap, body scroll lock, escape key handler.

```tsx
// Add to imports
import { AnimatePresence } from 'framer-motion';
import { Menu, X } from 'lucide-react';

// Add state + reduced motion check in HomePage component
const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
const prefersReducedMotion = useReducedMotion();

// Add ref for focus trap + hamburger button ref for focus return
const menuRef = useRef<HTMLElement>(null);
const hamburgerRef = useRef<HTMLButtonElement>(null);

// Add useEffect for escape key + body scroll lock + focus trap
useEffect(() => {
  if (!mobileMenuOpen) return;
  document.body.style.overflow = 'hidden';
  
  // Move focus to close button on open
  const closeBtn = menuRef.current?.querySelector<HTMLButtonElement>('[aria-label="Close menu"]');
  closeBtn?.focus();
  
  const handler = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { setMobileMenuOpen(false); return; }
    // Focus trap: cycle through focusable elements inside the panel
    if (e.key === 'Tab' && menuRef.current) {
      const focusable = menuRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    }
  };
  window.addEventListener('keydown', handler);
  return () => {
    document.body.style.overflow = '';
    window.removeEventListener('keydown', handler);
    // Return focus to hamburger button on close
    hamburgerRef.current?.focus();
  };
}, [mobileMenuOpen]);
```

Hamburger button (visible `md:hidden`, inside the nav next to auth buttons):
```tsx
<button
  ref={hamburgerRef}
  onClick={() => setMobileMenuOpen(true)}
  className="md:hidden flex h-9 w-9 items-center justify-center rounded-md hover:bg-surface-tertiary transition-colors"
  aria-label="Open navigation menu"
  aria-expanded={mobileMenuOpen}
>
  <Menu className="h-4 w-4 text-content-primary" />
</button>
```

Slide-in panel (AnimatePresence after </nav>):
```tsx
<AnimatePresence>
  {mobileMenuOpen && (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="fixed inset-0 bg-surface-primary/50 backdrop-blur-sm z-50 md:hidden"
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />
      <motion.nav
        ref={menuRef}
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 30 }}
        className="fixed top-0 right-0 bottom-0 w-72 bg-surface-primary border-l border-edge z-50 p-6 flex flex-col md:hidden"
        aria-label="Mobile navigation"
      >
        <div className="flex items-center justify-between mb-8">
          <span className="text-sm font-semibold">TinyOps</span>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-surface-tertiary"
            aria-label="Close menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col gap-1 flex-1">
          {[
            { href: '#how-it-works', label: 'How It Works' },
            { href: '#pricing', label: 'Pricing' },
            { href: '/docs', label: 'Docs' },
          ].map(link => (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center h-12 px-3 rounded-lg text-sm text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors"
            >
              {link.label}
            </Link>
          ))}
        </div>
        <div className="flex flex-col gap-3 pt-6 border-t border-edge">
          <Link href="/login"><Button variant="ghost" className="w-full">Log In</Button></Link>
          <Link href="/signup"><Button className="w-full">Get Started</Button></Link>
        </div>
      </motion.nav>
    </>
  )}
</AnimatePresence>
```

#### 1.2 Forgot Password Flow
**New files**:
- `packages/db/src/schema/password-reset-tokens.ts` — DB table
- `packages/db/drizzle/XXXX_add_password_reset_tokens.sql` — Migration
- `apps/web/src/app/forgot-password/page.tsx` — Request form
- `apps/web/src/app/reset-password/page.tsx` — Reset form
- `apps/web/src/app/api/auth/forgot-password/route.ts` — Send reset email
- `apps/web/src/app/api/auth/reset-password/route.ts` — Process reset token

**Database schema** (`packages/db/src/schema/password-reset-tokens.ts`):
```ts
import { pgTable, uuid, varchar, timestamp, boolean } from 'drizzle-orm/pg-core';
import { users } from './users';

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  token: varchar('token', { length: 255 }).unique().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  used: boolean('used').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
});
```

Export from `packages/db/src/index.ts` and run `drizzle-kit generate` then `db:migrate`.

**Environment prerequisite**: `EMAIL_API_KEY` and `EMAIL_FROM` must be added to `apps/web/.env.local` and the Vercel project settings for the web app. The email is sent directly via Resend HTTP API from the web app (not through the `apps/api` EmailProvider) to avoid cross-service coupling for auth flows.

**API route** (`apps/web/src/app/api/auth/forgot-password/route.ts`):
- Accept POST with `{ email }`
- **Rate limiting**: Check `password_reset_tokens` for recent tokens — if >= 3 tokens for this email in the last hour, silently return success without sending (prevents Resend quota abuse and inbox flooding). Also implement IP-based limiting via a simple in-memory Map (max 10 requests per IP per hour, cleared on 1h interval). **Size bound**: if Map.size exceeds 10,000 entries, clear the entire Map before inserting (prevents unbounded memory growth on warm serverless instances under sustained attack). Document this limitation inline.
- Always return success (prevent email enumeration)
- **Timing attack mitigation**: Process email sending asynchronously. Return the success response immediately regardless of whether a user was found. Use `waitUntil()` (Vercel edge) or fire-and-forget the token generation + email send so the response time is constant (~50ms) whether the user exists or not.
- If user exists with passwordHash (email user, not GitHub-only): generate `crypto.randomBytes(32).toString('base64url')` token (URL-safe, no dashes, 256-bit entropy), **invalidate all existing tokens** for this user (`UPDATE password_reset_tokens SET used = true WHERE userId = X AND used = false`), insert new token with 1h expiry, send email via Resend API
- If user exists with githubId only (no password): send a DIFFERENT email: "Your TinyOps account uses GitHub to sign in. Visit [login page] and click 'Continue with GitHub.'" This prevents the confusion where GitHub-only users wait for a reset email that never arrives.
- If user does not exist: do nothing (no email sent)
- Token format: `crypto.randomBytes(32).toString('base64url')` — 43 characters, URL-safe, no dashes
- Email content: plain text, "Reset your TinyOps password" subject, link to `/reset-password?token=X`
- **After success message, show delayed hint**: The forgot-password page shows "If an account exists, we sent a reset link." After 15 seconds, append: "Didn't receive it? Make sure you're using the email you signed up with, or try [signing in with GitHub]."

**API route** (`apps/web/src/app/api/auth/reset-password/route.ts`):
- Accept POST with `{ token, password }`
- **Input validation**: Validate token is a valid base64url string (43 chars) before querying DB. Validate password meets minimum length (8+ chars) server-side — matching the relaxed policy from Phase 2.7 (length only, no complexity gating). Do not trust client validation. Use a shared `PASSWORD_MIN_LENGTH` constant from `apps/web/src/lib/auth-constants.ts` (new file) to prevent policy divergence. This constant is also used by the `authorize` function in `auth.ts` for signup validation (see below).

**auth.ts server-side signup validation**: The current `authorize` function in `apps/web/src/lib/auth.ts` (line 130) accepts any non-empty password on signup. Add server-side minimum-length check using the shared constant:
```ts
import { PASSWORD_MIN_LENGTH } from './auth-constants';

// In authorize(), before hashing:
if (credentials.action === 'signup') {
  if (credentials.password.length < PASSWORD_MIN_LENGTH) {
    throw new Error('Password must be at least ' + PASSWORD_MIN_LENGTH + ' characters');
  }
  // ... existing signup logic
}
```

**Shared constant file** (`apps/web/src/lib/auth-constants.ts`):
```ts
export const PASSWORD_MIN_LENGTH = 8;
```

Import this in: `auth.ts` (signup validation), `reset-password/route.ts` (reset validation), and `signup/page.tsx` (client-side formValid check).
- Validate: token exists, not expired, not used
- Hash new password, update user, mark token as used
- Return success
- **Invalid/expired token UX**: Show clear message explaining why ("This link has expired" or "This link has already been used") with a button to request a new one inline (not just a link back to /forgot-password — embed a "Resend reset link" form right on the error state).

**Forgot password page** (`apps/web/src/app/forgot-password/page.tsx`):
- Same centered card layout as login (will use shared layout from Phase 2)
- Email input only, submit button "Send reset link"
- Success state: "If an account exists, we sent a reset link. Check your email."
- Back to login link

**Reset password page** (`apps/web/src/app/reset-password/page.tsx`):
- Read `token` from searchParams
- New password input with same segmented strength bar (from Phase 2.3)
- For Phase 1: use the existing checklist pattern; Phase 2.3 will upgrade it
- Submit → call reset API → on success show "Password updated" → redirect to /login
- Invalid/expired token: show error with link back to /forgot-password

**Login page update** (`apps/web/src/app/login/page.tsx`):
- Add "Forgot password?" link between label and input on password field:
```tsx
<div className="flex items-center justify-between">
  <label className="text-xs font-medium text-content-secondary">Password</label>
  <Link href="/forgot-password" className="text-2xs text-content-tertiary hover:text-accent transition-colors">
    Forgot password?
  </Link>
</div>
```

#### 1.3 Wire Pricing CTAs
**File**: `apps/web/src/app/(marketing)/page.tsx` (Pricing function, line 371)
**Changes**: Wrap each pricing CTA in a Link. Free/Pro/Team → `/signup?plan={name}`. Business → `mailto:hello@tinyops.dev?subject=TinyOps Business Plan`.

```tsx
{plan.name === 'Business' ? (
  <a href="mailto:hello@tinyops.dev?subject=TinyOps%20Business%20Plan">
    <Button variant="secondary" size="md" className="w-full">{plan.cta}</Button>
  </a>
) : (
  <Link href={`/signup${plan.name !== 'Free' ? `?plan=${plan.name.toLowerCase()}` : ''}`}>
    <Button variant={plan.highlighted ? 'primary' : 'secondary'} size="md" className="w-full">
      {plan.cta}
    </Button>
  </Link>
)}
```

#### 1.4 OG Meta Tags
**File**: `apps/web/src/app/layout.tsx`
**Changes**: Expand metadata export with OG tags, Twitter card, and proper description.

```tsx
export const metadata: Metadata = {
  title: 'TinyOps — Automated guardrails for your dev stack',
  description: 'Define trigger → condition → action rules across your dev stack. Monitor costs, enforce standards, and automate notifications — all in YAML.',
  metadataBase: new URL('https://tinyops.dev'),
  openGraph: {
    title: 'TinyOps — Automated guardrails for your dev stack',
    description: 'Define trigger → condition → action rules across your dev stack. Monitor costs, enforce standards, and automate notifications.',
    siteName: 'TinyOps',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'TinyOps — Automated guardrails for your dev stack',
    description: 'Define trigger → condition → action rules across your dev stack.',
  },
};
```

Note: Use `card: 'summary'` (not `'summary_large_image'`) until an OG image is available. Phase 3.4 will update to `'summary_large_image'` when the dashboard screenshot is added as OG image.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Password reset API: token generation, expiry validation, used-token rejection, password update
- Forgot password API: always returns success regardless of email existence (no enumeration)

#### Integration Tests:
- Full reset flow: request → email sent → token valid → password updated → old password fails → new password works

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] Password reset API tests pass
- [ ] Migration applies cleanly (`drizzle-kit generate` + `db:migrate`)

#### Manual Verification:
- [ ] Mobile: hamburger icon visible at <768px, opens slide-in panel, all nav links work, escape closes, body scroll locked
- [ ] Desktop: nav unchanged, hamburger hidden
- [ ] Forgot password: request form → email received → reset link works → can log in with new password
- [ ] Invalid/expired token shows error with retry link
- [ ] All pricing buttons navigate to correct destinations
- [ ] Social share preview renders title + description on Twitter/Slack

---

## Phase 2: Auth Page Craft (Shared Layout + OAuth UX + Error States + Accessibility)

### Overview
Elevate auth pages from template to considered product. Shared layout eliminates duplication, branded GitHub button signals the recommended path, loading/error states handle every edge case, and accessibility attributes make forms screen-reader compatible.

### Implementation:

#### 2.1 Shared Auth Layout
**New file**: `apps/web/src/app/(auth)/layout.tsx`
**Move files**: `apps/web/src/app/login/page.tsx` → `apps/web/src/app/(auth)/login/page.tsx`, same for `signup`, `forgot-password`, `reset-password`
**Changes**: Extract shared logo + container + entrance animation into layout. Remove duplicated markup from each page.

**Important**: Create this layout in Phase 1 (alongside forgot-password/reset-password page creation) to avoid temporary visual inconsistency. The forgot-password and reset-password pages created in Phase 1.2 should use this layout from the start. Move login/signup into the route group at the same time.

```tsx
// apps/web/src/app/(auth)/layout.tsx
'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { Zap } from 'lucide-react';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center px-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.25, 0.46, 0.45, 0.94] }}
        className="w-full max-w-sm"
      >
        <div className="flex flex-col items-center mb-8">
          <Link href="/" className="flex items-center gap-2.5 mb-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent">
              <Zap className="h-4 w-4 text-surface-primary" aria-hidden="true" />
            </div>
            <span className="text-lg font-semibold tracking-tight">TinyOps</span>
          </Link>
          <p className="text-2xs text-content-tertiary">Policy enforcement for engineering teams</p>
        </div>
        {children}
      </motion.div>
    </div>
  );
}
```

The `motion.div` entrance animation lives in the layout so all auth pages (login, signup, forgot-password, reset-password) animate in consistently. Each child page renders only its heading + form + switch link — no outer wrapper, no logo, no motion.div needed.

Note: NextAuth pages config (`pages: { signIn: '/login' }`) still resolves correctly — `(auth)` route group does not affect the URL path in Next.js.

**Signup page Suspense boundary**: When moved to `(auth)/signup/page.tsx`, wrap with Suspense (same pattern as login) since `useSearchParams()` will be needed for `?plan=` parameter from pricing CTAs.

```tsx
export default function SignupPage() {
  return (
    <Suspense fallback={<div className="animate-pulse text-sm text-content-tertiary">Loading...</div>}>
      <SignupForm />
    </Suspense>
  );
}
```

#### 2.2 Branded GitHub OAuth Button + Loading State + callbackUrl Sanitization
**Files**: `apps/web/src/app/(auth)/login/page.tsx`, `apps/web/src/app/(auth)/signup/page.tsx`
**Changes**: Replace current `bg-surface-secondary border border-edge` button with branded GitHub dark button. Add loading state with spinner. Sanitize callbackUrl to prevent open redirect.

```tsx
const [githubLoading, setGithubLoading] = useState(false);

// Sanitize callbackUrl — only allow relative paths (prevent open redirect including protocol-relative URLs)
const rawCallbackUrl = searchParams.get('callbackUrl');
const callbackUrl = rawCallbackUrl && rawCallbackUrl.startsWith('/') && !rawCallbackUrl.startsWith('//') ? rawCallbackUrl : '/dashboard';

const handleGitHubLogin = async () => {
  setGithubLoading(true);
  const { signIn } = await import('next-auth/react');
  signIn('github', { callbackUrl });
};

// Popup blocked / timeout fallback: if githubLoading for >5s, show recovery
useEffect(() => {
  if (!githubLoading) return;
  const timer = setTimeout(() => {
    setGithubTimeoutHint(true);
  }, 5000);
  return () => clearTimeout(timer);
}, [githubLoading]);

// In render:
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

{/* Popup blocked / timeout hint */}
{githubTimeoutHint && (
  <p className="text-2xs text-content-tertiary text-center -mt-4 mb-2">
    Popup not opening?{' '}
    <button type="button" onClick={() => { setGithubLoading(false); setGithubTimeoutHint(false); handleGitHubLogin(); }} className="text-accent hover:underline">
      Try again
    </button>
    {' '}— your browser may be blocking popups for this site.
  </p>
)}
```

Also add permission context below GitHub button on signup:
```tsx
<p className="text-2xs text-content-tertiary text-center -mt-4 mb-6">
  Read-only access. We never push code or modify your repos.
</p>
```

When `githubLoading` is true, add `pointer-events-none opacity-60` to the email form section to signal the page is transitioning.

#### 2.3 Password Segmented Bar (Signup) + Relaxed Gating
**File**: `apps/web/src/app/(auth)/signup/page.tsx`
**Changes**: Replace vertical checklist with horizontal segmented bar + inline compact requirements. **Relax submit gating**: change `formValid` from `emailValid && allChecksMet` to `emailValid && password.length >= PASSWORD_MIN_LENGTH`. The 4 password checks remain as visual guidance in the segmented bar (users see their password getting stronger) but do NOT gate the submit button. Only the 8-character minimum is enforced. This matches both the server-side policy and modern NIST guidance (length > complexity). Import `PASSWORD_MIN_LENGTH` from `@/lib/auth-constants`.

Replace the current `password.length > 0 && (...)` block (lines 147-162) with:
```tsx
{password.length > 0 && (
  <motion.div
    initial={{ opacity: 0, height: 0 }}
    animate={{ opacity: 1, height: 'auto' }}
    className="pt-2"
  >
    <div className="flex items-center gap-1">
      {passwordChecks.map((check, i) => (
        <div
          key={i}
          className={cn(
            "h-1 flex-1 rounded-full transition-colors duration-200",
            check.met ? "bg-accent" : "bg-edge"
          )}
        />
      ))}
      <span className="text-2xs text-content-tertiary ml-2 tabular-nums">
        {passwordChecks.filter(c => c.met).length}/{passwordChecks.length}
      </span>
    </div>
    <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2">
      {passwordChecks.map((check) => (
        <span key={check.label} className={cn(
          "text-2xs flex items-center gap-1 transition-colors",
          check.met ? "text-content-secondary" : "text-content-tertiary/50"
        )}>
          <Check className={cn("h-2.5 w-2.5", check.met ? "text-accent" : "text-content-tertiary/30")} />
          {check.label}
        </span>
      ))}
    </div>
  </motion.div>
)}
```

#### 2.4 Remove Mail Icon from Email Inputs
**Files**: Both login and signup pages
**Changes**: Remove `<Mail>` icon div, change `pl-10` to `px-3` on email input.

Delete:
```tsx
<Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-content-tertiary" />
```
Change input className from `pl-10 pr-3` to `px-3`.

#### 2.5 Enhanced Error States
**Files**: Both login and signup pages
**Changes**: Replace plain `text-xs text-danger` error with bordered error container + icon + ARIA attributes.

```tsx
{error && (
  <motion.div
    initial={{ opacity: 0, y: -4 }}
    animate={{ opacity: 1, y: 0 }}
    className="flex items-start gap-2 rounded-md border-l-4 border-danger bg-danger/5 px-3 py-2.5"
    role="alert"
    aria-live="polite"
  >
    <AlertCircle className="h-3.5 w-3.5 text-danger mt-0.5 shrink-0" />
    <div className="flex-1">
      <p className="text-xs text-danger">{error}</p>
      {/* Contextual recovery links */}
      {error.includes('already registered') && (
        <Link href="/login" className="text-2xs text-accent hover:underline mt-1 inline-block">
          Log in instead?
        </Link>
      )}
      {error.includes('Connection failed') && (
        <button type="button" onClick={() => { setError(''); }} className="text-2xs text-accent hover:underline mt-1 inline-block">
          Dismiss and retry
        </button>
      )}
      {error === 'Invalid email or password' && (
        <div className="flex gap-3 mt-1">
          <Link href="/forgot-password" className="text-2xs text-accent hover:underline">
            Forgot password?
          </Link>
          <button
            type="button"
            onClick={handleGitHubLogin}
            className="text-2xs text-accent hover:underline"
          >
            Try GitHub login
          </button>
        </div>
      )}
    </div>
  </motion.div>
)}
```

Add network error distinction in catch block:
```tsx
} catch (err) {
  if (err instanceof TypeError && err.message.includes('fetch')) {
    setError('Connection failed. Check your network and try again.');
  } else {
    setError('Something went wrong. Please try again.');
  }
}
```

#### 2.6 Accessibility Improvements
**Files**: Both login and signup pages
**Changes**:
- Add `id` to each input, `htmlFor` to each label
- Add `aria-label` to password toggle button
- Add `aria-busy="true"` to form during submission
- Expand touch target on password toggle to `p-2.5`

```tsx
// Password toggle
<button
  type="button"
  onClick={() => setShowPassword(!showPassword)}
  className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 text-content-tertiary hover:text-content-secondary transition-colors"
  aria-label={showPassword ? 'Hide password' : 'Show password'}
>
  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
</button>

// Form
<form onSubmit={handleEmailLogin} className="space-y-4" aria-busy={loading}>

// Label + input connection
<label htmlFor="email-input" className="text-xs font-medium text-content-secondary">Email</label>
<input id="email-input" type="email" ... />

<label htmlFor="password-input" className="text-xs font-medium text-content-secondary">Password</label>
<input id="password-input" type={showPassword ? 'text' : 'password'} ... />
```

#### 2.7 Copy Changes + Error Message Softening
**Files**: Login and signup pages
**Changes**:
- Login subtitle: "Log in to your account" → "Sign in to your workspace"
- Signup subtitle: "Start automating your dev workflow for free" → "Set up your workspace in under a minute"
- Terms text: Add links (to be created in Phase 3)
- **Signup error softening**: Change "Email already registered" to "This email may already be registered. Try logging in instead." — reduces certainty of email enumeration while maintaining the same recovery UX
- **Password gating change**: Relax `formValid` from requiring all 4 password checks to requiring `password.length >= 8` only. Keep all 4 checks as visual guidance (segmented bar still shows progress) but do NOT gate the submit button behind uppercase/number/special-char. This follows modern NIST guidance (length > complexity) and reduces signup friction for developers with password managers who generate unconventional formats. Server-side validation on signup should also only enforce 8-char minimum.
- **GitHub-only login detection**: Requires a change in `apps/web/src/lib/auth.ts` — the current `authorize` function (line 143) returns `null` for both "user not found" and "GitHub-only account" cases (`if (!existing || !existing.passwordHash) return null`). To distinguish these on the login page, change the GitHub-only case to throw a specific error:
```ts
// In authorize(), login path:
if (existing && !existing.passwordHash && existing.githubId) {
  throw new Error('github-only-account');
}
if (!existing || !existing.passwordHash) return null;
```
Then in the login page error handler, detect `result.error === 'github-only-account'` and show: "This account uses GitHub to sign in." with a "Continue with GitHub" button in the recovery links. For generic `CredentialsSignin` errors, show the standard "Invalid email or password" message.
- **Signup plan parameter handling**: When the signup page receives `?plan=pro` or `?plan=team` from pricing CTAs (Phase 1.3), store the selected plan in a cookie or localStorage before calling `signIn()`. The onboarding flow can read this to pre-select the plan tier. For Phase 2, the plan parameter is display-only (shown as a badge on the signup page: "Signing up for Pro plan"). Backend plan assignment happens during onboarding/checkout, not during signup. No backend contract change needed for Phase 2.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Shared auth layout renders logo + children
- GitHub button shows loading state when clicked
- Error component renders recovery links based on error message
- Password segmented bar fills correctly based on checks met

#### Integration Tests:
- Login flow: email → password → submit → redirect to dashboard
- Signup flow: email → password (all checks) → submit → redirect to onboarding
- GitHub OAuth: click → loading state shown → redirect initiated

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] Auth layout tests pass

#### Manual Verification:
- [ ] Login page: branded GitHub button, "Forgot password?" link, enhanced error with recovery links
- [ ] Signup page: segmented password bar, permission context below GitHub, no Mail icon
- [ ] Both pages: shared layout with tagline, proper label-input associations
- [ ] GitHub button: shows spinner + "Redirecting..." on click, form dims
- [ ] Error states: bordered container with icon, "Email already registered" shows "Log in instead?" link
- [ ] Password toggle: large enough touch target on mobile

---

## Phase 3: Content & Legal Pages (Terms, Privacy, Dashboard Screenshot)

### Overview
Create the minimal legal pages referenced on signup, fix dead links, and add a dashboard screenshot to the landing page — the #1 conversion lever identified by the consumer review.

### Implementation:

#### 3.1 Terms of Service Page
**New file**: `apps/web/src/app/(marketing)/terms/page.tsx`
**Content**: Minimal, honest beta terms. Not lawyer-reviewed but covers: what TinyOps is, data handling, encryption (AES-256-GCM), beta disclaimer, contact email. Static server component.

```tsx
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service — TinyOps',
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-surface-primary py-32 px-6">
      <article className="max-w-2xl mx-auto prose prose-invert prose-sm">
        <h1 className="text-2xl font-bold text-content-primary tracking-tight">Terms of Service</h1>
        <p className="text-xs text-content-tertiary">Last updated: April 2026</p>
        {/* Sections: Service description, Beta status, Acceptable use, Data handling, Limitation of liability, Contact */}
      </article>
    </main>
  );
}
```

#### 3.2 Privacy Policy Page
**New file**: `apps/web/src/app/(marketing)/privacy/page.tsx`
**Content**: What data is collected (email, GitHub profile), how it's stored (encrypted, tenant-isolated), third parties (Resend for email, Vercel for hosting, Railway for DB), data deletion (contact email), cookie policy (session only via NextAuth JWT).

#### 3.3 Link Terms/Privacy from Signup
**File**: `apps/web/src/app/(auth)/signup/page.tsx`
**Changes**: Make "Terms of Service and Privacy Policy" text into actual links:
```tsx
<p className="text-xs text-content-tertiary text-center mt-4 leading-relaxed">
  By signing up, you agree to our{' '}
  <Link href="/terms" className="text-content-secondary hover:text-content-primary underline">Terms of Service</Link>
  {' '}and{' '}
  <Link href="/privacy" className="text-content-secondary hover:text-content-primary underline">Privacy Policy</Link>.
</p>
```

#### 3.4 Dashboard Screenshot
**Action**: Capture a high-quality screenshot of the TinyOps dashboard with realistic data (protection score, active rules, recent activity). Save as `apps/web/public/images/dashboard-preview.png` (optimize to <200KB).

**Landing page addition** — insert after hero section CTA buttons, before the code preview:
```tsx
<ScrollFadeIn delay={0.6} className="mt-12">
  <div className="relative max-w-3xl mx-auto rounded-xl border border-edge overflow-hidden shadow-lg">
    <Image
      src="/images/dashboard-preview.png"
      alt="TinyOps dashboard showing protection score, active rules, and recent activity"
      width={1200}
      height={675}
      className="w-full"
      priority
    />
  </div>
</ScrollFadeIn>
```

Use this image as the OG image too (update `apps/web/src/app/layout.tsx` metadata).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Terms page renders without error
- Privacy page renders without error
- Signup Terms/Privacy links point to correct hrefs

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] Terms and Privacy pages are in the build output

#### Manual Verification:
- [ ] `/terms` renders readable content
- [ ] `/privacy` renders readable content
- [ ] Signup page Terms/Privacy links navigate correctly
- [ ] Dashboard screenshot displays on landing page, loads quickly
- [ ] OG image renders in social share previews

---

## Phase 4: Landing Page — Navigation & Hero Improvements

### Overview
Fix remaining critical landing page issues: dead links, nav scroll behavior, hero content tightening, code preview enhancements, and skip-to-content link.

### Implementation:

#### 4.1 Fix Dead Footer Links + Add Status Indicator
**File**: `apps/web/src/app/(marketing)/page.tsx` (Footer function, lines 425-445)
**Changes**:
- Point "Docs" to `/docs` (page exists)
- Remove "GitHub" and "Twitter" links (dead `#` hrefs)
- Add Terms and Privacy links
- Add status indicator
- Add final CTA

```tsx
function Footer() {
  return (
    <footer className="py-16 px-6">
      <div className="max-w-4xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent">
            <Zap className="h-3.5 w-3.5 text-surface-primary" />
          </div>
          <span className="text-sm font-semibold">TinyOps</span>
        </div>
        <div className="flex items-center gap-6 text-xs text-content-tertiary">
          <Link href="/pricing" className="hover:text-content-secondary transition-colors">Pricing</Link>
          <Link href="/docs" className="hover:text-content-secondary transition-colors">Docs</Link>
          <Link href="/terms" className="hover:text-content-secondary transition-colors">Terms</Link>
          <Link href="/privacy" className="hover:text-content-secondary transition-colors">Privacy</Link>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="flex h-2 w-2 rounded-full bg-accent" />
            <span className="text-2xs text-content-tertiary">Operational</span>
            {/* Static indicator for beta — wire to real status endpoint when available */}
          </div>
          <p className="text-2xs text-content-tertiary">&copy; 2026 TinyOps</p>
        </div>
      </div>
    </footer>
  );
}
```

#### 4.2 Nav Scroll Border Transition
**File**: `apps/web/src/app/(marketing)/page.tsx` (nav element, line 450)
**Changes**: Add scroll listener that toggles border visibility.

```tsx
const [scrolled, setScrolled] = useState(false);

useEffect(() => {
  const handler = () => setScrolled(window.scrollY > 20);
  window.addEventListener('scroll', handler, { passive: true });
  return () => window.removeEventListener('scroll', handler);
}, []);

// On nav element:
<nav className={cn(
  "fixed top-0 inset-x-0 z-50 glass border-b transition-colors duration-200",
  scrolled ? "border-edge" : "border-transparent"
)}>
```

#### 4.3 Hero Content Tightening
**File**: `apps/web/src/app/(marketing)/page.tsx` (Hero function)
**Changes**:
1. **Replace headline**: "Simple rules for your dev workflow" → **"Automated guardrails for your dev stack"** — differentiates from generic automation tools (Zapier, n8n) and communicates POLICY ENFORCEMENT and PROTECTION, the product's core value. Alternative candidates if this doesn't land: "Policy enforcement your team won't hate" / "The rules engine for everything that isn't CI/CD"
2. Badge: trim to "Now in beta" only
3. Secondary CTA: change from button to text link with ChevronDown
4. Add "why" sentence below subtitle: "Stop relying on humans to catch what automation can prevent."

Badge:
```tsx
<span className="text-xs text-accent font-medium">Now in beta</span>
```

CTA section:
```tsx
<div className="flex items-center justify-center gap-6">
  <Link href="/signup">
    <Button size="lg" className="text-base px-8 h-12">
      Get Started Free
      <ArrowRight className="h-4 w-4" />
    </Button>
  </Link>
  <Link
    href="#how-it-works"
    className="text-sm text-content-secondary hover:text-content-primary transition-colors flex items-center gap-1.5"
  >
    See how it works
    <ChevronDown className="h-3.5 w-3.5" />
  </Link>
</div>
```

#### 4.4 Code Preview Enhancements
**File**: `apps/web/src/app/(marketing)/page.tsx` (Hero code block + ExampleRules code block)
**Changes**:
1. Add line numbers to hero code preview
2. Add `overflow-x-auto` to prevent mobile overflow
3. Add hover border shift on hero code block
4. Add "Copy" button to ExampleRules code block

Hero code block: add `overflow-x-auto` to `<pre>`, add `group` to the container div, add hover border transition:
```tsx
<div className="rounded-xl border border-edge hover:border-accent/20 transition-colors duration-200 bg-surface-secondary/80 backdrop-blur-sm overflow-hidden">
```

ExampleRules: add copy button in the code block header:
```tsx
<div className="flex items-center justify-between px-4 py-2.5 border-b border-edge bg-surface-secondary/50">
  <div className="flex items-center gap-1.5">
    {/* dots + filename */}
  </div>
  <CopyButton text={activeRule.yaml} />
</div>
```

Import `CopyButton` from `@/components/ui/copy-button`.

#### 4.5 Skip-to-Content Link
**File**: `apps/web/src/app/(marketing)/page.tsx`
**Changes**: Add skip link as first element inside `<main>`:

```tsx
<a
  href="#main-content"
  className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-surface-primary"
>
  Skip to main content
</a>
```

Add `id="main-content"` to the Hero section element.

#### 4.6 Mock Execution Result Below YAML
**File**: `apps/web/src/app/(marketing)/page.tsx` (Hero function, after code block)
**Changes**: Add a small card showing a rule execution result — demonstrates outcome, not just configuration.

```tsx
<ScrollFadeIn delay={0.9} className="mt-4">
  <div className="max-w-lg mx-auto flex items-center gap-3 rounded-lg border border-edge/50 bg-surface-secondary/30 px-4 py-3">
    <div className="flex h-6 w-6 items-center justify-center rounded-full bg-accent/10 shrink-0">
      <Check className="h-3 w-3 text-accent" />
    </div>
    <div className="flex-1 min-w-0">
      <p className="text-2xs text-content-secondary truncate">
        <span className="text-accent font-medium">pr-without-tests</span> fired — GitHub comment posted on PR #42
      </p>
    </div>
    <span className="text-2xs text-content-tertiary shrink-0">2 min ago</span>
  </div>
</ScrollFadeIn>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Nav scroll state toggles border class
- Skip-to-content link is the first focusable element
- CopyButton in ExampleRules triggers clipboard write

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] No dead links in footer (verify with link checker or manual)

#### Manual Verification:
- [ ] Footer links all navigate to real pages
- [ ] Status indicator visible in footer
- [ ] Nav border appears on scroll, disappears at top
- [ ] Hero badge shows "Now in beta" only
- [ ] Secondary CTA is text link with chevron
- [ ] Code block has hover border effect
- [ ] Copy button works on example rules
- [ ] Skip-to-content link appears on Tab, navigates correctly
- [ ] Execution result card visible below hero code

---

## Phase 5: Landing Page — Section Polish

### Overview
Refine each landing page section: icon consistency, visual flow improvements, grid layout fixes, pricing treatment, FAQ grouping, social proof, and accessibility attributes.

### Implementation:

#### 5.1 Problem Section: Emoji → Lucide Icons
**File**: `apps/web/src/app/(marketing)/page.tsx` (Problem function)
**Changes**: Replace emoji strings with Lucide icons in accent-tinted circles.

```tsx
import { DollarSign, GitPullRequest, Database } from 'lucide-react';

const problems = [
  { icon: DollarSign, title: 'Vercel cost alerts', desc: 'Cron job that checks billing API and posts to Slack' },
  { icon: GitPullRequest, title: 'PR quality checks', desc: 'GitHub webhook that comments when tests are missing' },
  { icon: Database, title: 'Database monitors', desc: 'Polling script that watches table row counts' },
];

// In render, replace <span className="text-2xl mb-3 block">{p.icon}</span> with:
<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 mb-4">
  <p.icon className="h-5 w-5 text-accent" />
</div>
```

#### 5.2 How It Works: Step Numbers + Connecting Line
**File**: `apps/web/src/app/(marketing)/page.tsx` (HowItWorks function)
**Changes**: Reduce step numbers from `text-5xl font-bold text-accent/20` to `text-xs font-mono text-accent/60`. Add horizontal connecting line on desktop.

```tsx
<ScrollStaggerList className="relative grid grid-cols-1 md:grid-cols-3 gap-8">
  {/* Connecting line (desktop only) */}
  <div className="hidden md:block absolute top-[52px] left-[16.67%] right-[16.67%] h-px bg-edge" />
  {steps.map((s) => (
    <ScrollStaggerItem key={s.num}>
      <div>
        <span className="text-xs font-mono text-accent/60 mb-3 block">{s.num}.</span>
        <div className="relative z-10 flex h-10 w-10 items-center justify-center rounded-xl bg-accent/10 mb-4">
          <s.icon className="h-5 w-5 text-accent" />
        </div>
        <h3 className="text-base font-semibold text-content-primary mb-2">{s.title}</h3>
        <p className="text-sm text-content-tertiary leading-relaxed">{s.desc}</p>
      </div>
    </ScrollStaggerItem>
  ))}
</ScrollStaggerList>
```

Also update the step descriptions to mention onboarding packs:
- Step 3 desc: "Send a Slack message, create an issue, send an email. Or use pre-built protection packs to get started in 3 minutes."

#### 5.3 Integrations: Fixed Grid + Brand Logos + Coming Soon
**File**: `apps/web/src/app/(marketing)/page.tsx` (Integrations function)
**Changes**:
1. Switch from `flex flex-wrap` to `grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5`
2. Add SVG brand marks (GitHub Octocmark, Vercel triangle, Supabase icon, Slack mark) — store as inline SVG components or small SVG files in `public/integrations/`
3. Add "coming soon" row below

For initial implementation, keep Lucide icons but switch to fixed grid. Brand SVGs can be added as a follow-up if time permits:
```tsx
<ScrollStaggerList className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4 max-w-3xl mx-auto">
```

Add coming soon row:
```tsx
<div className="flex justify-center gap-3 mt-8">
  {['PagerDuty', 'Linear', 'Datadog'].map(name => (
    <span key={name} className="text-2xs text-content-tertiary/50 border border-edge/50 rounded-lg px-3 py-1.5">
      {name}
    </span>
  ))}
  <span className="text-2xs text-content-tertiary/50 italic">+ more coming</span>
</div>
```

#### 5.4 Example Rules: Tab Accessibility
**File**: `apps/web/src/app/(marketing)/page.tsx` (ExampleRules function)
**Changes**: Add ARIA attributes for tabs pattern.

```tsx
<div className="flex gap-3 mb-6" role="tablist" aria-label="Rule examples">
  {exampleRules.map((r) => (
    <button
      key={r.id}
      onClick={() => setActive(r.id)}
      role="tab"
      aria-selected={active === r.id}
      aria-controls={`tabpanel-${r.id}`}
      className={cn(/* existing classes */)}
    >
      {r.label}
    </button>
  ))}
</div>
<motion.div
  key={active}
  id={`tabpanel-${active}`}
  role="tabpanel"
  aria-labelledby={active}
  // ... existing props
>
```

#### 5.5 Pricing: Replace Float Badge + Add Comparison Row
**File**: `apps/web/src/app/(marketing)/page.tsx` (Pricing function)
**Changes**:
1. Remove absolute-positioned "Popular" badge
2. Add `border-t-2 border-t-accent` to highlighted plan
3. Change pricing headline to "Simple pricing"
4. Add compact feature comparison table below cards

Replace badge + card treatment:
```tsx
<div className={cn(
  'rounded-xl border p-6 flex flex-col h-full transition-all',
  plan.highlighted
    ? 'border-accent/40 bg-accent/[0.03] ring-1 ring-accent/20 border-t-2 border-t-accent'
    : 'border-edge bg-surface-secondary/30 hover:border-edge-secondary',
)}>
  {/* Remove the <span>Popular</span> entirely */}
```

Add comparison table after the card grid (show 4-5 key differentiators):
```tsx
<div className="mt-12 overflow-x-auto">
  <table className="w-full text-xs text-content-tertiary">
    <thead>
      <tr className="border-b border-edge">
        <th className="text-left py-3 font-medium text-content-secondary w-40">Feature</th>
        {plans.map(p => <th key={p.name} className="text-center py-3 font-medium w-28">{p.name}</th>)}
      </tr>
    </thead>
    <tbody>
      {[
        { name: 'Rules', values: ['5', '50', 'Unlimited', 'Unlimited'] },
        { name: 'Executions/day', values: ['100', '5,000', '25,000', 'Unlimited'] },
        { name: 'Integrations', values: ['2', '10', 'Unlimited', 'Unlimited'] },
        { name: 'Team members', values: [false, false, true, true] },
        { name: 'Priority support', values: [false, true, true, true] },
      ].map(feature => (
        <tr key={feature.name} className="border-b border-edge/50">
          <td className="py-2.5">{feature.name}</td>
          {(feature.values as (string | boolean)[]).map((val, i) => (
            <td key={i} className="text-center py-2.5">
              {val === true ? <Check className="h-3.5 w-3.5 text-accent mx-auto" /> :
               val === false ? <span className="text-content-tertiary/30">—</span> :
               val}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
</div>
```

#### 5.6 FAQ: Grouped + 2-Column
**File**: `apps/web/src/app/(marketing)/page.tsx` (FAQ function)
**Changes**: Group FAQs into categories, render in 2-column grid on desktop, add `aria-expanded` to accordion buttons.

```tsx
const faqGroups = [
  {
    label: 'Product',
    items: [faqs[0], faqs[1], faqs[2], faqs[4]], // What is it, code needed, integrations, self-host
  },
  {
    label: 'Security & Billing',
    items: [faqs[3], faqs[5]], // Data security, plan limits
  },
];

// Render as 2-column grid:
<div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2">
  {faqGroups.map(group => (
    <div key={group.label}>
      <p className="text-2xs text-content-tertiary uppercase tracking-wider mb-3 mt-4 first:mt-0">{group.label}</p>
      <div className="space-y-2">
        {group.items.map((faq, i) => (
          <button
            key={faq.q}
            onClick={() => setOpenId(openId === faq.q ? null : faq.q)}
            aria-expanded={openId === faq.q}
            className="w-full rounded-xl border border-edge p-5 text-left hover:bg-surface-secondary/30 transition-colors"
          >
            {/* ... existing content */}
          </button>
        ))}
      </div>
    </div>
  ))}
</div>
```

Note: `openId` state type changes from `number | null` to `string | null` (use `faq.q` as key instead of index).

#### 5.7 Social Proof Metrics Bar
**File**: `apps/web/src/app/(marketing)/page.tsx` (insert between Hero and Problem sections)
**Changes**: Add honest beta metrics below hero. Use real numbers if available, otherwise use product-capability metrics.

```tsx
// Renamed from SocialProof → ProductMetrics (these are capabilities, not adoption proof)
// TODO: Replace with real user metrics (teams, rules executed, uptime) when available
function ProductMetrics() {
  return (
    <section className="pb-12 px-6">
      <div className="flex items-center justify-center gap-8 md:gap-12">
        <div className="text-center">
          <span className="text-lg font-semibold text-content-primary tabular-nums">5</span>
          <p className="text-2xs text-content-tertiary mt-0.5">Integrations</p>
        </div>
        <div className="h-8 w-px bg-edge" />
        <div className="text-center">
          <span className="text-lg font-semibold text-content-primary tabular-nums">3</span>
          <p className="text-2xs text-content-tertiary mt-0.5">Trigger types</p>
        </div>
        <div className="h-8 w-px bg-edge" />
        <div className="text-center">
          <span className="text-lg font-semibold text-content-primary tabular-nums">YAML</span>
          <p className="text-2xs text-content-tertiary mt-0.5">Config format</p>
        </div>
      </div>
    </section>
  );
}
```

Place between `<Hero />` and `<Problem />` in the HomePage render as `<ProductMetrics />`. When real user metrics exist, swap content to adoption signals: "X rules executed", "Y teams", "99.9% uptime" — and rename back to `SocialProof` at that point.

#### 5.8 Reduced Motion Verification
**Files**: `apps/web/src/components/motion/reveal-heading.tsx`, `apps/web/src/components/motion/scroll-fade-in.tsx`
**Changes**: Verify that `useReducedMotion()` from Framer Motion is checked. If not present, add it so that JS-driven animations also respect `prefers-reduced-motion`.

```tsx
import { useReducedMotion } from 'framer-motion';

// Inside component:
const prefersReducedMotion = useReducedMotion();

// Use simpler variants when reduced motion is preferred:
const variants = prefersReducedMotion
  ? { hidden: { opacity: 0 }, visible: { opacity: 1 } }
  : { hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0 } };
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Problem section renders Lucide icons (not emojis)
- FAQ groups render in 2 columns on desktop
- Tab ARIA attributes are correctly set
- SocialProof component renders metrics

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] No accessibility warnings from tab role mismatches

#### Manual Verification:
- [ ] Problem section: accent-tinted icon circles, consistent with How It Works
- [ ] How It Works: small mono step numbers, connecting line visible on desktop, hidden on mobile
- [ ] Integrations: even 5-column grid, coming soon row visible
- [ ] Example Rules: tab + panel have correct ARIA, copy button works
- [ ] Pricing: accent top border on Pro, no floating badge, comparison table below cards, all CTAs navigate
- [ ] FAQ: 2 columns on desktop, grouped headers visible, aria-expanded toggles
- [ ] Social proof metrics visible between hero and problem sections
- [ ] Reduced motion: animations simplified when prefers-reduced-motion is on

---

## Phase 6: Final QA & Cross-Cutting Polish

### Overview
Final pass for consistency, performance, and remaining edge cases. Verify everything works end-to-end across devices and screen readers.

### Implementation:

#### 6.1 OAuth Error Recovery
**File**: `apps/web/src/app/(auth)/login/page.tsx`
**Changes**: Handle OAuth callback errors from searchParams.

```tsx
const authError = searchParams.get('error');
useEffect(() => {
  if (authError === 'OAuthCallback') {
    setError('GitHub authentication failed. This can happen with org SSO policies. Try again or sign in with email.');
  } else if (authError === 'OAuthAccountNotLinked') {
    setError('This email is already registered with a different sign-in method. Try signing in with email instead.');
  } else if (authError) {
    setError('Authentication failed. Please try again.');
  }
}, [authError]);
```

#### 6.2 OAuth Callback Redirect State
**File**: `apps/web/src/app/(auth)/login/page.tsx`
**Changes**: Show brief "Entering workspace..." when redirecting after OAuth callback.

```tsx
const isOAuthCallback = searchParams.has('callbackUrl') && !authError;
// If this is a post-OAuth redirect with session, show transition state briefly
```

This is a subtle UX detail — only implement if the OAuth callback visually causes a flash. If the redirect is instant, skip this.

#### 6.3 Mobile Pricing Responsive Fix
**File**: `apps/web/src/app/(marketing)/page.tsx` (comparison table from Phase 5.5)
**Changes**: Hide comparison table on mobile (<768px) — the pricing cards already contain the same information, so the table is supplementary on desktop only. This avoids horizontal scrolling which is a UX anti-pattern.

```tsx
<div className="mt-12 hidden md:block">
  <table className="w-full text-xs text-content-tertiary">
```

On mobile, the pricing cards (already stacked 1-column via `grid-cols-1`) provide all the information needed.

#### 6.4 Full Accessibility Audit Checklist
Run through every page and verify:
- [ ] Skip-to-content link on landing page (Phase 4.5)
- [ ] All form inputs have associated labels via htmlFor/id (Phase 2.6)
- [ ] Error messages have role="alert" and aria-live="polite" (Phase 2.5)
- [ ] Password toggle has aria-label (Phase 2.6)
- [ ] FAQ buttons have aria-expanded (Phase 5.6)
- [ ] Tab/tabpanel roles on example rules (Phase 5.4)
- [ ] Mobile menu has aria-label, aria-expanded (Phase 1.1)
- [ ] Color contrast passes AA (verify emerald accent on dark surfaces)
- [ ] All touch targets >= 44px on mobile

#### 6.5 Lighthouse Performance Check
Run Lighthouse on:
- Landing page (`/`)
- Login page (`/login`)
- Signup page (`/signup`)

Target: Performance > 90, Accessibility > 90, Best Practices > 90.

Likely action items:
- Add `loading="lazy"` to dashboard screenshot if below fold
- Ensure fonts are preloaded via `next/font`
- Verify no layout shift from ScrollFadeIn animations

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- OAuth error messages render correctly for each error type

#### Integration Tests:
- Full journey: landing page → signup → onboarding (verify no broken links or missing states)
- Full journey: landing page → login → dashboard
- Mobile: hamburger → nav → pricing CTA → signup

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] `pnpm --filter @tinyops/web typecheck` passes
- [ ] All unit tests pass
- [ ] Lighthouse scores: Performance > 90, Accessibility > 90

#### Manual Verification:
- [ ] Full signup flow works (email + GitHub OAuth)
- [ ] Full login flow works (email + GitHub OAuth)
- [ ] Forgot password flow works end-to-end
- [ ] Mobile nav works on real device / simulator
- [ ] All pricing CTAs navigate correctly
- [ ] Social sharing preview renders correctly (test on Twitter card validator)
- [ ] Screen reader navigation works through landing page
- [ ] No console errors on any page
- [ ] No dead links anywhere on the site

---

## Review Finding Resolutions (Cross-Cutting)

Items that apply across multiple phases, resolved here for completeness.

### Zap Icon Accessibility
All instances of the Zap logo icon must include `aria-hidden="true"` since the adjacent text "TinyOps" provides the accessible name. Apply to: shared auth layout, landing page nav, landing page footer.

### Inline Email Validation Accessibility
The email validation message ("Please enter a valid email address") that appears on blur should include `aria-live="polite"` so screen readers announce the error:
```tsx
{emailTouched && email.length > 0 && !emailValid && (
  <p className="text-2xs text-danger" aria-live="polite">Please enter a valid email address</p>
)}
```

### CopyButton Component Verification
`apps/web/src/components/ui/copy-button.tsx` exists in the Phase 1 component library (confirmed in file listing). No new component needed — import directly.

### Hero Code Preview Line Numbers
Phase 4.4 adds line numbers to the hero code preview. Implementation:
```tsx
<pre className="p-5 text-sm font-mono leading-relaxed text-left overflow-x-auto">
  {heroLines.map((line, i) => (
    <div key={i} className="flex">
      <span className="select-none w-6 text-content-tertiary/30 text-right mr-4 tabular-nums text-xs">{i + 1}</span>
      <span>{line}</span>
    </div>
  ))}
</pre>
```

### Token Cleanup Strategy
Add a note in Phase 1.2 migration: create an index on `(userId, createdAt)` for efficient cleanup queries. For beta, run manual cleanup monthly (`DELETE FROM password_reset_tokens WHERE created_at < NOW() - INTERVAL '7 days'`). Before production, add a scheduled cleanup (cron or Vercel cron job) to delete tokens older than 24h.

### Free Tier Integration Limit — IN SCOPE for Phase 2
The free tier allows 2 integrations, but a basic evaluation requires 3 (GitHub + Slack + Vercel/Supabase). **Decision: Increase Free tier to 3 integrations.** This is a single-line data change in the plans array on the landing page (Phase 5.5) and in the backend plan enforcement logic. No trial system needed.

**Frontend change** (Phase 5.5): Update `plans[0].features` from `'2 integrations'` to `'3 integrations'`. Update comparison table `Integrations` row from `['2', '10', ...]` to `['3', '10', ...]`.

**Backend change**: Update the plan limit for `free` tier integrations from 2 → 3 in whatever config/constant defines plan limits (locate via `grep -r "integrations.*2" apps/api/`). This is a 1-line change.

This unblocks the basic evaluation path (source + target + notification) without introducing trial infrastructure complexity.

### In-Memory Rate Limiting Limitation
The IP-based rate limiting via in-memory Map (Phase 1.2) will reset on every Vercel serverless cold start. This is acceptable for beta because the per-email DB-based check (3 tokens/email/hour) is the primary defense. The in-memory Map is a secondary layer that catches bulk abuse from a single IP within a warm instance. Document this limitation with an inline comment.

### Docs Page Verification
Before linking `/docs` in 3 prominent locations (desktop nav, mobile nav, footer), verify the page at `apps/web/src/app/(marketing)/docs/page.tsx` renders substantive content. If it's a placeholder or sparse, link to a single "Getting Started" section anchor instead of the full page.

### Changelog Link
Add to footer (Phase 4.1) alongside existing links: `<Link href="https://github.com/Okekejr/tinyops/releases">Changelog</Link>` — signals active development to decision-makers evaluating product maturity. If no GitHub releases exist yet, defer this link.

### Hero Rule Repetition
The hero code preview, ExampleRules first tab, and mock execution result all reference `vercel-cost-guard`. To reduce repetition, change the hero code preview to show `pr-without-tests` (the PR check rule) and keep the execution result referencing it: "pr-without-tests fired — GitHub comment posted." This shows a different use case in the hero vs. the examples section.

### FAQ State Type Migration
Phase 5.6 changes `openId` from `number | null` to `string | null`. Ensure ALL references to `openId` comparison use `faq.q` (string) not index `i` (number). The onClick handler, the aria-expanded check, and the motion.div height animation all must use `faq.q` consistently.

### 'use client' on Landing Page
The marketing page is a client component due to `useState` in FAQ, ExampleRules, and mobile menu. For Phase 2, this is acceptable. As a future optimization (post-Phase 2), extract FAQ, ExampleRules, and MobileNav as separate client components and make the page itself a server component to reduce client JS bundle.

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | Coverage |
|-------|-----------|----------|
| 1 | Unit + Integration | Password reset API (token gen, expiry, reset), migration |
| 2 | Unit | Auth layout, GitHub loading state, error recovery links, password bar |
| 3 | Unit | Legal page rendering, link validation |
| 4 | Unit | Scroll state, skip-to-content, copy button |
| 5 | Unit | Icon rendering, FAQ grouping, ARIA attributes, social proof |
| 6 | Integration | Full user journeys, OAuth error handling, Lighthouse audit |

## Performance Considerations

- Dashboard screenshot: optimize to <200KB, use `next/image` with `priority` if in hero, `loading="lazy"` otherwise
- No new JS bundles — all additions use existing dependencies (framer-motion, lucide-react, next/link)
- Password reset API routes are lightweight (DB lookup + email send)
- Mobile menu uses AnimatePresence — no mount cost when closed
- Comparison table uses native HTML `<table>` — no charting library needed

## Migration Notes

- **Database**: One new table (`password_reset_tokens`). Generate migration with `drizzle-kit generate`, apply with `db:migrate`. No data migration needed.
- **Route groups**: Moving auth pages into `(auth)/` route group does NOT change URLs. `/login` and `/signup` remain the same. Verify NextAuth `pages.signIn` still resolves.
- **No breaking changes**: All modifications are additive. No existing API contracts change. No component APIs change.

## References

- Original ticket: GitHub Issue #38
- Business review: `.context/business-review-issue-38-phase2-r2.md`
- UX review: `.context/ux-review-issue-38-phase2-r2.md`
- Consumer review: `.context/consumer-review-issue-38-phase2-r2.md`
- Brand identity: `.context/brand-identity.md`
- Current auth: `apps/web/src/app/login/page.tsx`, `apps/web/src/app/signup/page.tsx`
- Current landing: `apps/web/src/app/(marketing)/page.tsx`
- Auth backend: `apps/web/src/lib/auth.ts`
- User schema: `packages/db/src/schema/users.ts`
- Design system: `apps/web/src/app/globals.css`, `apps/web/tailwind.config.ts`
- Phase 1 components: `apps/web/src/components/ui/` (30 files)
- Email provider: `apps/api/src/modules/integrations/providers/email.provider.ts`
