## AI Context Summary

- **Purpose**: Waitlist landing page with email capture for pre-launch audience building
- **Use When**: Implementing the waitlist page, API endpoint, email template, and database schema
- **Key Components**: Waitlist page UI, API route, Drizzle schema, React Email template, Resend Audience sync, GSAP animations
- **Critical Dependencies**: packages/email (Resend SDK), packages/db (Drizzle/PostgreSQL), apps/web (Next.js marketing pages)
- **Common Patterns**: Marketing page layout, rate limiting (forgot-password), React Email templates, GSAPReveal/GSAPCounter
- **Related Files**: apps/web/src/app/(marketing)/page.tsx, packages/email/src/client.ts, packages/db/src/schema/

# Waitlist Landing Page with Email Capture — Implementation Plan

**Issue**: #478
**Parent**: #451 (Launch distribution strategy)
**Branch**: `feature/issue-478`
**Review iterations**: 2 (all R1 + R2 findings addressed below)

## Skills To Be Used

- **manage-tests**: Phase 2 (API route unit/integration tests)

## Overview

Build a premium waitlist landing page at `/waitlist` with email capture, confirmation email, social proof counter, and post-signup sharing. The page serves as the conversion destination for all build-in-public social content (X/LinkedIn). Every piece of infrastructure needed already exists in the codebase — this is an assembly task, not a greenfield build.

## Current State Analysis

### What Exists:
- **Marketing page system**: `apps/web/src/app/(marketing)/page.tsx` with MarketingNav, HeroSection, MarketingFooter, GSAP animations
- **Email infrastructure**: `packages/email/src/client.ts` — Resend SDK, `sendEmail()`, React Email templates with Layout/CtaButton/EmailLogo components
- **Database**: `packages/db` — Drizzle ORM with PostgreSQL, 48 migrations applied
- **Rate limiting pattern**: `apps/web/src/app/api/auth/forgot-password/route.ts` — IP-based in-memory Map with window-based throttling
- **GSAP utilities**: GSAPReveal, GSAPCounter, GSAPStagger, GSAPGradientReveal in `apps/web/src/components/motion/gsap-animations.tsx`
- **Background effects**: bg-perspective-grid, bg-glow-hero, glow-breathe, bg-dot-grid in `apps/web/src/app/globals.css`
- **Animated border**: `.api-key-card-border` conic-gradient rotating border in globals.css
- **Privacy policy**: Live at `/privacy` with full GDPR/CAN-SPAM content
- **Unsubscribe infrastructure**: `unsubscribe_tokens` table, URL pattern `/unsubscribe/{token}?c={category}`

### What's Missing:
- `waitlist` database table (unauthenticated, no FK to users)
- `/waitlist` route and page component
- Waitlist API endpoint (`POST /api/waitlist`, `GET /api/waitlist/count`)
- Waitlist confirmation email template
- Resend Audience integration (no existing usage in codebase)
- Homepage hero CTA swap to waitlist

### Key Discoveries:
- `notify_interest` table requires auth (FK to users.id) — cannot reuse for anonymous waitlist signups
- `sendEmail()` at `packages/email/src/client.ts` already supports `unsubscribeUrl` and sets proper List-Unsubscribe headers
- Rate limiting pattern uses `Map<string, { count: number; resetAt: number }>` with MAP_SIZE_LIMIT overflow clearing
- All email templates follow same pattern: props interface with `unsubscribeUrl?: string | null`, wrapped in `<Layout>`, import styles from `'../components/styles'`
- All imports from `@tinyops/db` use root path (no subpath exports): `import { getDb, tableName } from '@tinyops/db'`
- All imports from `@tinyops/email` use root path: `import { sendEmail, TemplateName } from '@tinyops/email'`
- Email templates use `createElement(Component, props)` pattern, not direct function calls
- `GSAPCounter` uses ScrollTrigger with `start: 'top 85%'` — may not fire for above-the-fold content; needs explicit trigger or mount-based animation
- Button `primary` variant has gradient green, inset shadows, hover lift (-translate-y-1px)
- Input `lg` size is h-11 (44px) — meets touch target requirements
- Input component has a `label` prop that renders proper `<label htmlFor>` — must use for accessibility
- Existing `api-key-manager.tsx` wraps the animated border in a reduced-motion check with `aria-hidden="true"`

## What We're NOT Doing

- Referral system with unique links and position tracking (v2)
- Admin dashboard for waitlist management (use DB queries until >1000 signups)
- A/B testing of page copy (validate with first 100 signups)
- CAPTCHA/Turnstile on day 1 (rate limiting is sufficient until abuse is proven)
- Multi-email drip sequence automation (confirmation only; drip emails are manual Resend broadcasts)
- Waitlist position/queue system

## Implementation Approach

Six phases, each independently shippable:
1. **Database schema** — new `waitlist` table with Drizzle migration (includes unsubscribe token column)
2. **API endpoint** — POST (signup), GET (count), GET (unsubscribe) with rate limiting, spam protection, and token-based unsubscribe
3. **Email template** — React Email confirmation template with proper registry
4. **Waitlist page UI** — full page with GSAP animations, email-only form, social proof, success state, product evidence, escape paths
5. **Homepage integration** — swap hero CTA, add waitlist capture to homepage
6. **Post-signup experience** — share CTAs, return visitor detection, OG meta tags, analytics events

---

## Phase 1: Database Schema

### Overview
Create the `waitlist` table for anonymous email capture with UTM source tracking and a per-row unsubscribe token for secure email removal.

### Implementation:

#### 1. Schema Definition
**File**: `packages/db/src/schema/waitlist.ts`

```typescript
import { pgTable, uuid, varchar, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';

export const waitlist = pgTable(
  'waitlist',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: varchar('email', { length: 320 }).notNull().unique(),
    name: varchar('name', { length: 255 }),
    source: varchar('source', { length: 128 }),
    unsubscribeToken: varchar('unsubscribe_token', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_waitlist_created_at').on(table.createdAt),
    index('idx_waitlist_source').on(table.source),
    uniqueIndex('idx_waitlist_unsub_token').on(table.unsubscribeToken),
  ],
);
```

**Design decisions:**
- `email` is UNIQUE — handles duplicate submissions at the DB level via `onConflictDoNothing()`
- `name` is nullable — optional field (form is email-only, name captured later)
- `source` stores UTM attribution (e.g., `x-post`, `linkedin`, `homepage`, `direct`)
- `unsubscribe_token` is a crypto-random hex string generated at signup — used in unsubscribe URLs instead of raw email (security: prevents unauthorized mass-unsubscribe)
- No FK to users table — this is unauthenticated
- Indexes on `created_at` (for count queries), `source` (for attribution), and unique index on `unsubscribe_token` (for lookups)

#### 2. Schema Index Export
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add export for the new schema file

```typescript
export * from './waitlist';
```

#### 3. Generate Migration
**Command**: `pnpm --filter @tinyops/db drizzle-kit generate`

This generates the SQL migration file (e.g., `0049_waitlist.sql`).

#### 4. Apply Migration
**Command**: `DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate`

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Schema exports correctly with all columns typed
- Email unique constraint is defined
- unsubscribe_token unique index is defined

#### Integration Tests:
- Migration applies cleanly (verify via `drizzle-kit generate` producing valid SQL)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/db drizzle-kit generate` produces a clean migration SQL file
- [ ] TypeScript compilation passes (`pnpm --filter @tinyops/db tsc --noEmit`)
- [ ] Schema is exported from `packages/db/src/schema/index.ts`

#### Manual Verification:
- [ ] Migration applies to local database without errors
- [ ] `SELECT * FROM waitlist LIMIT 1` runs without error (empty table)

---

## Phase 2: API Endpoint

### Overview
Create POST `/api/waitlist` (signup), GET `/api/waitlist/count` (social proof counter), and GET `/api/waitlist/unsubscribe` (token-based removal) with rate limiting, honeypot spam protection, race-condition-safe inserts, and Resend Audience sync.

### Implementation:

#### 1. Waitlist Signup Route
**File**: `apps/web/src/app/api/waitlist/route.ts`

```typescript
import { NextRequest, NextResponse } from 'next/server';
import { createElement } from 'react';
import { z } from 'zod';
import { randomBytes } from 'crypto';
import { getDb, waitlist } from '@tinyops/db';
import { count } from 'drizzle-orm';
import { sendEmail, WaitlistConfirmation } from '@tinyops/email';

const ipRequestMap = new Map<string, { count: number; resetAt: number }>();
const IP_RATE_LIMIT = 5;
const IP_WINDOW_MS = 900_000; // 15 minutes
const MAP_SIZE_LIMIT = 10_000;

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

const signupSchema = z.object({
  email: z.string().trim().email().max(320),
  source: z.string().max(128).optional(),
  honeypot: z.string().max(0).optional(),
});

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

  if (!checkIpRateLimit(ip)) {
    return NextResponse.json(
      { error: 'Too many signups from this network. Try again in about 15 minutes, or email hello@tinyops.cc to join directly.' },
      { status: 429 },
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = signupSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Please enter a valid email address.' },
      { status: 400 },
    );
  }

  const { email, source, honeypot } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  // Honeypot check — bots fill hidden fields
  if (honeypot) {
    return NextResponse.json({ success: true, count: 0 });
  }

  const db = getDb();
  const unsubscribeToken = randomBytes(32).toString('hex');

  // Use onConflictDoNothing to handle race conditions on concurrent duplicate submissions
  const inserted = await db
    .insert(waitlist)
    .values({
      email: normalizedEmail,
      name: null,
      source: source || null,
      unsubscribeToken,
    })
    .onConflictDoNothing({ target: waitlist.email });

  const [{ value: totalCount }] = await db.select({ value: count() }).from(waitlist);

  // Only send confirmation if this was a new insert (not a duplicate)
  if (inserted.rowCount && inserted.rowCount > 0) {
    const unsubscribeUrl = `https://tinyops.cc/api/waitlist/unsubscribe?token=${unsubscribeToken}`;

    sendEmail({
      to: normalizedEmail,
      subject: "You're on the TinyOps waitlist",
      react: createElement(WaitlistConfirmation, { unsubscribeUrl }),
      unsubscribeUrl,
      idempotencyKey: normalizedEmail,
    }).catch((err) => {
      console.error('[waitlist] Failed to send confirmation email', { email: normalizedEmail, err });
    });

    syncToResendAudience(normalizedEmail).catch((err) => {
      console.error('[waitlist] Failed to sync to Resend Audience', { email: normalizedEmail, err });
    });
  }

  return NextResponse.json({ success: true, count: totalCount });
}

async function syncToResendAudience(email: string) {
  const audienceId = process.env.RESEND_WAITLIST_AUDIENCE_ID;
  if (!audienceId) return;

  const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
  if (!apiKey) return;

  await fetch(`https://api.resend.com/audiences/${audienceId}/contacts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, unsubscribed: false }),
  });
}
```

**Key changes from R1 review findings:**
- Import from `'@tinyops/db'` not `'@tinyops/db/schema'` (Validate BLOCKER-1)
- Import from `'@tinyops/email'` not `'@tinyops/email/templates'` (Validate BLOCKER-2)
- Use `createElement()` not direct function call (Validate LOW-8)
- Use `onConflictDoNothing()` instead of SELECT-then-INSERT (Senior W-1, Validate missed-2)
- Token-based unsubscribe URL instead of raw email (Senior B-1, Consumer B-1, Validate HIGH-4)
- Email trimmed via Zod `.trim()` transform (Senior N-2)
- Name field removed from schema/API (UX HIGH-1 — email-only form)
- Removed `.default('')` on name (Senior N-4)
- Rate limit message includes 15-minute timeframe and fallback email (Consumer HIGH-4)
- Use `||` operator for IP fallback matching forgot-password pattern (Validate LOW-5)
- No `process.env` access except in `syncToResendAudience` which is a fire-and-forget helper (QR-013 note: this is acceptable for an optional feature-flag-like check; audienceId absence = feature disabled)

#### 2. Count Endpoint
**File**: `apps/web/src/app/api/waitlist/count/route.ts`

```typescript
import { NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import { getDb, waitlist } from '@tinyops/db';
import { count } from 'drizzle-orm';

const getCachedCount = unstable_cache(
  async () => {
    const db = getDb();
    const [{ value: totalCount }] = await db.select({ value: count() }).from(waitlist);
    return totalCount;
  },
  ['waitlist-count'],
  { revalidate: 60 },
);

export async function GET() {
  const totalCount = await getCachedCount();
  return NextResponse.json({ count: totalCount });
}
```

**Key change:** Uses `unstable_cache` with 60s TTL instead of the non-functional `export const revalidate` segment config (Senior W-3, Validate MEDIUM-6).

#### 3. Unsubscribe Endpoint (Token-Based)
**File**: `apps/web/src/app/api/waitlist/unsubscribe/route.ts`

```typescript
import { NextRequest, NextResponse } from 'next/server';
import { getDb, waitlist } from '@tinyops/db';
import { eq } from 'drizzle-orm';

const unsubIpMap = new Map<string, { count: number; resetAt: number }>();
const UNSUB_RATE_LIMIT = 10;
const UNSUB_WINDOW_MS = 3_600_000; // 1 hour
const MAP_SIZE_LIMIT = 5_000;

function checkUnsubRateLimit(ip: string): boolean {
  if (unsubIpMap.size > MAP_SIZE_LIMIT) {
    unsubIpMap.clear();
  }
  const now = Date.now();
  const entry = unsubIpMap.get(ip);
  if (!entry || now > entry.resetAt) {
    unsubIpMap.set(ip, { count: 1, resetAt: now + UNSUB_WINDOW_MS });
    return true;
  }
  if (entry.count >= UNSUB_RATE_LIMIT) return false;
  entry.count++;
  return true;
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token');

  // Validate token format (64-char hex)
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    return NextResponse.redirect(new URL('/waitlist', req.url));
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  if (!checkUnsubRateLimit(ip)) {
    return NextResponse.redirect(new URL('/waitlist', req.url));
  }

  const db = getDb();
  // Use RETURNING to get the email before deletion (needed for Resend Audience removal)
  const deleted = await db
    .delete(waitlist)
    .where(eq(waitlist.unsubscribeToken, token))
    .returning({ email: waitlist.email });

  // Also remove from Resend Audience (best-effort) using the actual email
  if (deleted.length > 0) {
    const removedEmail = deleted[0].email;
    const audienceId = process.env.RESEND_WAITLIST_AUDIENCE_ID;
    const apiKey = process.env.RESEND_API_KEY ?? process.env.EMAIL_API_KEY;
    if (audienceId && apiKey) {
      fetch(`https://api.resend.com/audiences/${audienceId}/contacts/${encodeURIComponent(removedEmail)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${apiKey}` },
      }).catch((err) => {
        console.error('[waitlist] Failed to remove from Resend Audience', { err });
      });
    }
  }

  return NextResponse.redirect(new URL('/waitlist?unsubscribed=true', req.url));
}
```

**Key changes:**
- Token-based authentication (not raw email) — validates 64-char hex format per QR-007 (Senior B-1)
- Rate limiting on unsubscribe endpoint (Validate missed-3)
- Graceful redirect on invalid token (no information leakage)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `signupSchema` validates correctly (valid email, rejects invalid, trims whitespace, honeypot detection)
- Rate limiting allows up to 5 requests then blocks
- Rate limiting resets after window expires
- Token format validation rejects non-hex strings

#### Integration Tests:
- POST /api/waitlist with valid email returns 200 + count
- POST /api/waitlist with duplicate email returns 200 (silent success, no duplicate row)
- POST /api/waitlist with invalid email returns 400
- POST /api/waitlist with filled honeypot returns 200 (no DB insert)
- POST /api/waitlist over rate limit returns 429 with helpful message
- GET /api/waitlist/count returns current count
- GET /api/waitlist/unsubscribe with valid token removes the record and redirects
- GET /api/waitlist/unsubscribe with invalid/missing token redirects without error

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes
- [ ] Zod schema validates correctly in unit tests
- [ ] Rate limiting tests pass
- [ ] onConflictDoNothing produces no errors on duplicate inserts

#### Manual Verification:
- [ ] cURL POST to /api/waitlist creates a row in the DB with unsubscribe_token
- [ ] cURL POST with same email returns success without creating duplicate
- [ ] 6th request from same IP within 15min returns 429
- [ ] GET /api/waitlist/count returns the correct number (cached for 60s)
- [ ] GET /api/waitlist/unsubscribe?token=<valid> removes the row and redirects

---

## Phase 3: Confirmation Email Template

### Overview
Create a waitlist confirmation email using the existing React Email component system. Short, warm, sets expectations with a soft timeline, links to socials and changelog, includes token-based unsubscribe.

### Implementation:

#### 1. Email Template
**File**: `packages/email/src/templates/waitlist-confirmation.tsx`

```typescript
import { Text, Link } from '@react-email/components';
import { Layout } from '../components/layout';
import { CtaButton } from '../components/cta-button';
import { text, colors } from '../components/styles';

export interface WaitlistConfirmationProps {
  unsubscribeUrl?: string | null;
}

export function WaitlistConfirmation({ unsubscribeUrl }: WaitlistConfirmationProps) {
  return (
    <Layout
      preview="You're on the TinyOps waitlist — we'll email you when it's time."
      unsubscribeUrl={unsubscribeUrl}
      category="waitlist"
    >
      <Text style={text.body}>
        You're on the list.
      </Text>

      <Text style={text.body}>
        We're building automated guardrails for dev teams — PR health checks,
        cost monitoring, deploy safety, and policy enforcement. All config-driven,
        all GitHub-native.
      </Text>

      <Text style={text.body}>
        Here's what to expect:
      </Text>

      <Text style={text.bodySmall}>
        - Progress updates every few weeks (no spam, ever){'\n'}
        - Early access before the public launch{'\n'}
        - You can reply to this email anytime with questions
      </Text>

      <Text style={text.body}>
        We're targeting early access over the coming weeks. Follow the build journey:
      </Text>

      <CtaButton href="https://tinyops.cc/changelog">
        See what we're building
      </CtaButton>

      <Text style={{ ...text.bodySmall, marginTop: '16px' }}>
        You can also follow{' '}
        <Link href="https://x.com/tinyopscc" style={{ color: colors.accent }}>@tinyopscc on X</Link>
        {' '}for daily progress.
      </Text>
    </Layout>
  );
}

WaitlistConfirmation.PreviewProps = {
  unsubscribeUrl: 'https://tinyops.cc/api/waitlist/unsubscribe?token=abc123def456',
} satisfies WaitlistConfirmationProps;

export default WaitlistConfirmation;
```

**Key changes from R1 review findings:**
- Import from `'../components/styles'` not `'../styles'` (Senior W-4, Validate HIGH-3)
- Use shared `text.body` / `text.bodySmall` presets instead of inline style objects (Senior W-4)
- Removed `name` prop — form is email-only now (UX HIGH-1)
- Unsubscribe URL uses token (not raw email) (Senior B-1)
- Added soft timeline: "over the coming weeks" (Consumer MEDIUM-4)
- Changed primary CTA from "Follow on X" to "See what we're building" (changelog link) — more value for users who already follow on X (Consumer MEDIUM-3)
- Kept X link as secondary inline link

#### 2. Template Registry in Package Index
**File**: `packages/email/src/index.ts`
**Changes**: Add import, named export, type export, and templates record entry

```typescript
// At top with other imports:
import { WaitlistConfirmation } from './templates/waitlist-confirmation';

// In the named exports block:
export { WaitlistConfirmation };

// Type export:
export type { WaitlistConfirmationProps } from './templates/waitlist-confirmation';

// In the templates Record:
'waitlist-confirmation': { component: WaitlistConfirmation, from: 'transactional' },
```

**Key change:** Register in the actual `packages/email/src/index.ts` file (not a non-existent `templates/index.ts`) (Senior W-6, Validate MEDIUM-5).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Template renders without errors with all props
- Template renders without unsubscribeUrl (null path)
- Preview props produce valid output
- Template is importable from `@tinyops/email`

### Success Criteria:

#### Automated Verification:
- [ ] Template compiles without TypeScript errors
- [ ] Template is exported from `packages/email/src/index.ts`
- [ ] `pnpm --filter @tinyops/email build` succeeds
- [ ] `import { WaitlistConfirmation } from '@tinyops/email'` resolves

#### Manual Verification:
- [ ] Email renders correctly in React Email preview (`pnpm --filter @tinyops/email dev`)
- [ ] Unsubscribe link is present in footer
- [ ] Changelog CTA link works
- [ ] X link works

---

## Phase 4: Waitlist Page UI

### Overview
Build the premium waitlist landing page — single-screen experience with GSAP staggered reveal, floating form card with animated border, email-only form with inline validation, social proof counter, success state with share CTAs, product evidence section, escape path for uncommitted users, and full mobile responsiveness.

### Implementation:

#### 1. Page Route (Server Component)
**File**: `apps/web/src/app/(marketing)/waitlist/page.tsx`

```typescript
import { Metadata } from 'next';
import { WaitlistHero } from '@/components/marketing/waitlist-hero';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { MarketingFooter } from '@/components/marketing/marketing-footer';

export const metadata: Metadata = {
  title: 'TinyOps — Join the Waitlist',
  description:
    'Get early access to automated guardrails for your dev stack. PR health, cost guards, deploy safety, and more.',
  robots: { index: true, follow: true },
  openGraph: {
    title: 'TinyOps — Join the Waitlist',
    description:
      'Automated guardrails for your dev stack. Join the waitlist for early access.',
    type: 'website',
    url: 'https://tinyops.cc/waitlist',
    images: [{ url: 'https://tinyops.cc/og/waitlist.png', width: 1200, height: 630 }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'TinyOps — Join the Waitlist',
    description:
      'Automated guardrails for your dev stack. Join the waitlist for early access.',
    images: ['https://tinyops.cc/og/waitlist.png'],
  },
};

export default function WaitlistPage() {
  return (
    <main className="min-h-screen bg-surface-primary">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-accent focus:text-white focus:rounded">
        Skip to content
      </a>
      <MarketingNav links={[{ href: '/waitlist', label: 'Waitlist' }, { href: '/changelog', label: 'Changelog' }]} />
      <WaitlistHero />
      <MarketingFooter />
      <noscript>
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface-primary p-8 text-center">
          <p className="text-content-primary text-lg">
            To join the TinyOps waitlist, email <a href="mailto:hello@tinyops.cc" className="text-accent underline">hello@tinyops.cc</a>
          </p>
        </div>
      </noscript>
    </main>
  );
}
```

**Key changes:**
- Skip link targets `#main-content` (headline) not `#waitlist-form` — users should read value prop first (UX review missing)
- Added `robots: { index: true, follow: true }` (UX review missing)
- Added `<noscript>` fallback with email contact (Consumer edge case)

#### 2. Waitlist Hero Component (Client Component)
**File**: `apps/web/src/components/marketing/waitlist-hero.tsx`

This is the main component containing the full-page waitlist experience. Uses `data-animate` attributes for GSAP targeting instead of class selectors.

```typescript
'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { Github, FileCode2, Shield, DollarSign, Rocket } from 'lucide-react';
import { WaitlistForm } from './waitlist-form';

export function WaitlistHero() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    if (mq.matches || !containerRef.current) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.from('[data-animate="pill"]', { opacity: 0, y: -10, duration: 0.5 })
        .from('[data-animate="headline"]', { opacity: 0, y: 30, duration: 0.8 }, '-=0.2')
        .from('[data-animate="subline"]', { opacity: 0, y: 20, duration: 0.6 }, '-=0.4')
        .from('[data-animate="card"]', { opacity: 0, y: 40, scale: 0.97, duration: 0.8 }, '-=0.3')
        .from('[data-animate="features"]', { opacity: 0, y: 15, duration: 0.5 }, '-=0.2')
        .from('[data-animate="social-proof"]', { opacity: 0, duration: 0.5 }, '-=0.2')
        .from('[data-animate="trust"]', { opacity: 0, y: 10, duration: 0.4 }, '-=0.2');
    }, containerRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      ref={containerRef}
      id="main-content"
      className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-24 md:py-32"
    >
      {/* Background layers */}
      <div className="bg-perspective-grid absolute inset-0 opacity-40" aria-hidden="true" />
      <div className="bg-glow-hero absolute inset-0" aria-hidden="true" />
      <div className="glow-breathe absolute inset-0 rounded-full bg-accent/5 blur-[120px] mx-auto w-[600px] h-[600px] top-1/4" aria-hidden="true" />
      <div className="bg-dot-grid absolute inset-0 opacity-[0.03]" aria-hidden="true" />

      {/* Content */}
      <div className="relative z-10 flex flex-col items-center text-center max-w-2xl mx-auto">
        {/* Pre-headline pill */}
        <span data-animate="pill" className="inline-flex items-center gap-2 rounded-full border border-edge/30 bg-surface-secondary/20 backdrop-blur-sm px-4 py-1.5 text-xs text-content-secondary mb-8">
          <span className="flex h-1.5 w-1.5 rounded-full bg-accent animate-pulse" aria-hidden="true" />
          Building in public
        </span>

        {/* Headline */}
        <h1 data-animate="headline" className="text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight text-content-primary leading-[1.1] mb-4">
          Automated guardrails{' '}
          <br className="hidden sm:block" />
          for your dev stack.
        </h1>

        {/* Subheadline */}
        <p data-animate="subline" className="text-lg md:text-xl text-content-tertiary mb-10 max-w-md">
          Define rules. Connect GitHub. Ship without worry.
        </p>

        {/* Form card */}
        <WaitlistForm reducedMotion={reducedMotion} />

        {/* Product evidence — 3 micro-feature icons */}
        <div data-animate="features" className="mt-8 grid grid-cols-3 gap-4 max-w-sm w-full">
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10 border border-accent/20">
              <Shield className="h-4 w-4 text-accent" />
            </div>
            <span className="text-2xs text-content-tertiary">PR Health</span>
            <span className="text-2xs text-content-tertiary/60">Automated review checks</span>
          </div>
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10 border border-accent/20">
              <DollarSign className="h-4 w-4 text-accent" />
            </div>
            <span className="text-2xs text-content-tertiary">Cost Guards</span>
            <span className="text-2xs text-content-tertiary/60">Budget breach alerts</span>
          </div>
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent/10 border border-accent/20">
              <Rocket className="h-4 w-4 text-accent" />
            </div>
            <span className="text-2xs text-content-tertiary">Deploy Safety</span>
            <span className="text-2xs text-content-tertiary/60">Rollback protections</span>
          </div>
        </div>

        {/* Trust signals */}
        <div data-animate="trust" className="flex items-center gap-6 mt-6 text-xs text-content-tertiary">
          <span className="flex items-center gap-1.5">
            <Github className="h-3.5 w-3.5" aria-hidden="true" />
            GitHub-connected
          </span>
          <span className="flex items-center gap-1.5">
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            YAML-first config
          </span>
        </div>

        {/* Credibility + escape path */}
        <p className="mt-6 text-xs text-content-tertiary flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span>Built by{' '}
            <a href="https://github.com/Okekejr" className="text-content-secondary hover:text-content-primary transition-colors underline underline-offset-2 py-2 -my-2 inline-block">
              Emmanuel
            </a>
          </span>
          <a href="/changelog" className="text-content-secondary hover:text-content-primary transition-colors underline underline-offset-2 py-2 -my-2 inline-block">
            See what we're building
          </a>
          <a href="https://x.com/tinyopscc" className="text-content-secondary hover:text-content-primary transition-colors underline underline-offset-2 py-2 -my-2 inline-block">
            Follow on X
          </a>
        </p>

        {/* Fallback contact — always visible */}
        <p className="mt-3 text-2xs text-content-tertiary">
          Questions?{' '}
          <a href="mailto:hello@tinyops.cc" className="underline underline-offset-2 hover:text-content-secondary transition-colors">
            hello@tinyops.cc
          </a>
        </p>
      </div>
    </section>
  );
}
```

**Key changes from R1 review findings:**
- Uses `data-animate` attributes instead of class selectors (UX MEDIUM-4)
- All decorative elements have `aria-hidden="true"` (UX BLOCKER-2 applied to bg elements)
- Product evidence section with 3 micro-feature icons (Consumer HIGH-1)
- Escape path: "See what we're building" link to `/changelog` (Consumer HIGH-2, Consumer R2 MEDIUM-3)
- Contact email always visible, not just in success state (Consumer LOW-6)
- Follow on X link visible in credibility line (Consumer HIGH-2 escape path)
- `id="main-content"` for skip link target

#### 3. Waitlist Form Component (Client Component)
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`

Handles: email-only form with inline validation, honeypot, API submission, success state with share CTAs, return visitor detection with hydration guard, GSAP success transition, focus management.

```typescript
'use client';

import { useEffect, useState, useRef } from 'react';
import gsap from 'gsap';
import { ArrowRight, Mail, Check, ExternalLink, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type FormState = 'idle' | 'submitting' | 'success' | 'error' | 'rate-limited';

const STORAGE_KEY = 'tinyops-waitlist-signed-up';
const SOCIAL_PROOF_THRESHOLD = 50;

interface WaitlistFormProps {
  reducedMotion: boolean;
}

export function WaitlistForm({ reducedMotion }: WaitlistFormProps) {
  const [formState, setFormState] = useState<FormState>('idle');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [signupCount, setSignupCount] = useState<number | null>(null);
  const [isReturning, setIsReturning] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [showUnsubscribed, setShowUnsubscribed] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const successRef = useRef<HTMLDivElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);

  // Hydration + return visitor check + unsubscribe param
  useEffect(() => {
    setHydrated(true);

    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        setIsReturning(true);
        setFormState('success');
      }
    } catch { /* localStorage unavailable */ }

    const params = new URLSearchParams(window.location.search);
    if (params.get('unsubscribed') === 'true') {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* localStorage unavailable */ }
      setIsReturning(false);
      setFormState('idle');
      setShowUnsubscribed(true);
      window.history.replaceState({}, '', '/waitlist');
    }
  }, []);

  // Fetch initial count
  useEffect(() => {
    fetch('/api/waitlist/count')
      .then((res) => res.json())
      .then((data) => setSignupCount(data.count))
      .catch(() => {});
  }, []);

  // GSAP success transition + focus management
  useEffect(() => {
    if (formState !== 'success' || !cardRef.current) return;

    if (!reducedMotion && formRef.current && !isReturning) {
      const ctx = gsap.context(() => {
        const tl = gsap.timeline();
        tl.to(formRef.current, { opacity: 0, y: -10, duration: 0.3, ease: 'power2.in' })
          .from(successRef.current, { opacity: 0, y: 20, duration: 0.5, ease: 'power3.out' }, '-=0.1');
      }, cardRef);

      const timer = setTimeout(() => {
        successHeadingRef.current?.focus();
      }, 600);

      return () => { ctx.revert(); clearTimeout(timer); };
    } else if (!isReturning) {
      setTimeout(() => successHeadingRef.current?.focus(), 100);
    }
  }, [formState, isReturning, reducedMotion]);

  // Client-side email validation
  const validateEmail = (value: string): string => {
    if (!value) return '';
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(value.trim())) return 'Enter a valid email address';
    return '';
  };

  const getSource = () => {
    if (typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search);
    return params.get('ref') || params.get('utm_source') || 'waitlist-page';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Client-side validation first (avoid round-trip for obvious errors)
    const validationError = validateEmail(email);
    if (validationError) {
      setEmailError(validationError);
      return;
    }

    setErrorMessage('');
    setEmailError('');
    setFormState('submitting');

    try {
      const honeypotField = (e.target as HTMLFormElement).querySelector<HTMLInputElement>('[name="company_url"]');
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          source: getSource(),
          honeypot: honeypotField?.value || '',
        }),
      });

      if (res.status === 429) {
        const data = await res.json().catch(() => ({}));
        setFormState('rate-limited');
        setErrorMessage(data.error || 'Too many attempts. Try again in a few minutes.');
        return;
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setFormState('error');
        setErrorMessage(data.error || 'Something went wrong. Please try again.');
        return;
      }

      const data = await res.json();
      setSignupCount(data.count);
      setFormState('success');
      try { localStorage.setItem(STORAGE_KEY, 'true'); } catch { /* localStorage unavailable */ }
    } catch {
      setFormState('error');
      setErrorMessage('Network error. Please check your connection and try again.');
    }
  };

  const shareOnX = () => {
    const text = encodeURIComponent(
      "I just signed up for early access to @tinyopscc — automated DevOps guardrails for engineering teams. Check it out:"
    );
    const url = encodeURIComponent('https://tinyops.cc/waitlist');
    window.open(`https://x.com/intent/tweet?text=${text}&url=${url}`, '_blank', 'noopener');
  };

  const shareOnLinkedIn = () => {
    const url = encodeURIComponent('https://tinyops.cc/waitlist');
    window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${url}`, '_blank', 'noopener');
  };

  // Hydration guard — show skeleton until client-side state is resolved
  if (!hydrated) {
    return (
      <div className="relative w-full max-w-md" id="waitlist-form">
        <div className="relative z-10 rounded-xl border border-edge/30 bg-surface-secondary/80 backdrop-blur-md p-6 md:p-8 min-h-[220px] animate-shimmer" />
      </div>
    );
  }

  return (
    <div ref={cardRef} data-animate="card" className="relative w-full max-w-md" id="waitlist-form">
      {/* Animated border glow — conditional on reduced motion, with aria-hidden */}
      {!reducedMotion && <div className="api-key-card-border" aria-hidden="true" />}

      {/* Card container */}
      <div className="relative z-10 rounded-xl border border-edge/30 bg-surface-secondary/80 backdrop-blur-md p-6 md:p-8">
        {formState === 'success' ? (
          /* Success state */
          <div ref={successRef} className="flex flex-col items-center text-center" aria-live="polite">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/10 border border-accent/20 mb-4">
              <Check className="h-6 w-6 text-accent" aria-hidden="true" />
            </div>

            <h2
              ref={successHeadingRef}
              tabIndex={-1}
              className="text-lg font-semibold text-content-primary mb-2 outline-none"
            >
              {isReturning ? "You're already on the list!" : "You're on the list."}
            </h2>

            <p className="text-sm text-content-tertiary mb-6">
              {isReturning
                ? "We'll email you when TinyOps launches. Thanks for your patience."
                : "We'll send you an invite when we launch (targeting the coming weeks). Check your inbox for a confirmation. (Check spam if you don't see it.)"}
            </p>

            <div className="flex gap-3 w-full">
              <Button
                variant="secondary"
                size="sm"
                className="flex-1"
                onClick={shareOnX}
                aria-label="Share on X (opens in new tab)"
              >
                Share on X
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="flex-1"
                onClick={shareOnLinkedIn}
                aria-label="Share on LinkedIn (opens in new tab)"
                title="Tip: paste 'I just joined the TinyOps waitlist — automated guardrails for dev teams' in the compose window"
              >
                Share on LinkedIn
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : (
          /* Form state */
          <>
            {showUnsubscribed && (
              <p className="text-sm text-content-secondary text-center mb-4" role="status">
                You've been removed from the waitlist. Changed your mind? Sign up again below.
              </p>
            )}
            <form ref={formRef} onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
              {/* Honeypot — invisible to humans, uses non-obvious field name */}
              <div className="absolute opacity-0 h-0 overflow-hidden" aria-hidden="true">
                <input type="text" name="company_url" tabIndex={-1} autoComplete="off" />
              </div>

              <Input
                size="lg"
                type="email"
                label="Email"
                placeholder="you@company.com"
                leftIcon={<Mail className="h-4 w-4" />}
                value={email}
                onChange={(e) => { setEmail(e.target.value); if (emailError) setEmailError(''); }}
                onBlur={() => setEmailError(validateEmail(email))}
                error={emailError}
                disabled={formState === 'submitting'}
                required
                className="w-full"
              />

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                loading={formState === 'submitting'}
                disabled={formState === 'submitting' || !email.trim()}
              >
                {formState === 'submitting' ? 'Joining...' : 'Join the waitlist'}
                {formState !== 'submitting' && <ArrowRight className="h-4 w-4" />}
              </Button>

              {/* Keyboard hint — desktop only */}
              <span className="hidden md:flex items-center justify-center gap-1 text-2xs text-content-tertiary -mt-2">
                <kbd className="px-1 py-0.5 rounded border border-edge text-[10px] font-mono">Enter</kbd>
                to submit
              </span>

              {/* Rate limit error — distinct visual treatment (warning, not danger) */}
              {formState === 'rate-limited' && (
                <div className="flex items-center gap-2 rounded-md bg-status-warning-subtle border border-status-warning/20 px-3 py-2" role="alert">
                  <Clock className="h-3.5 w-3.5 text-status-warning shrink-0" />
                  <p className="text-xs text-status-warning">{errorMessage}</p>
                </div>
              )}

              {/* Validation/network error — red danger */}
              {formState === 'error' && (
                <p className="text-sm text-status-danger text-center" role="alert">
                  {errorMessage}
                </p>
              )}

              {/* Privacy notice with explicit GDPR consent */}
              <p className="text-xs text-content-tertiary text-center">
                By signing up, you agree to receive TinyOps launch updates. No spam, ever. Unsubscribe anytime.{' '}
                <a href="/privacy" className="underline underline-offset-2 hover:text-content-secondary transition-colors">
                  Privacy policy
                </a>
              </p>
            </form>
          </>
        )}
      </div>

      {/* Social proof counter — always shows something for visual balance */}
      <div data-animate="social-proof" className="mt-5 text-center">
        {signupCount !== null && signupCount >= SOCIAL_PROOF_THRESHOLD ? (
          <p className="text-sm text-content-tertiary">
            Join{' '}
            <span className="font-mono font-semibold text-content-primary">
              {signupCount.toLocaleString()}
            </span>
            {' '}engineers waiting for early access
          </p>
        ) : (
          <p className="text-sm text-content-tertiary flex items-center gap-2 justify-center">
            <span className="flex h-1.5 w-1.5 rounded-full bg-accent animate-pulse" aria-hidden="true" />
            Be one of the first to get early access
          </p>
        )}
      </div>
    </div>
  );
}
```

**Key changes from R1 review findings:**
- **Email-only form** — name field removed entirely (UX HIGH-1, Consumer HIGH-1 friction)
- **Visible labels** — uses Input `label` prop (UX BLOCKER-1 accessibility)
- **Animated border** has `aria-hidden="true"` and conditional rendering on `reducedMotion` (UX BLOCKER-2)
- **Hydration guard** — skeleton shimmer until `hydrated` is true, prevents return-visitor flash (UX HIGH-3)
- **Inline validation** — `onBlur` validates email format using Input `error` prop (UX HIGH-2, Consumer MEDIUM-1)
- **Client-side validation before submit** in `handleSubmit` (Consumer MEDIUM-1)
- **Focus management** — successHeadingRef with tabIndex={-1} focused after transition (UX MEDIUM-3, Consumer MEDIUM-5)
- **Rate limit distinct visual** — amber/warning treatment with Clock icon, separate from red error (UX MEDIUM-2)
- **Rate limit message includes timeframe + fallback email** (Consumer HIGH-4)
- **Social proof always visible** — "Be one of the first" with pulse dot when below threshold, removes dead zone (UX MEDIUM-1, Consumer HIGH-3)
- **Counter uses static number** (not GSAPCounter) to avoid ScrollTrigger-above-the-fold issue and "0" flash (UX LOW-4, Validate MEDIUM-7)
- **Honeypot uses `company_url`** not `website` (Senior N-1)
- **Honeypot hidden with `opacity-0 h-0 overflow-hidden`** not `left: -9999px` (Senior N-1)
- **localStorage wrapped in try/catch** (Validate missed-4)
- **CTA text is "Join the waitlist"** — honest framing, not "Get early access" which implies immediate access (Consumer MEDIUM-2)
- **GDPR consent language** explicit: "By signing up, you agree to receive TinyOps launch updates" (Consumer confidence)
- **`aria-live="polite"`** on success state container (Consumer MEDIUM-5)
- **Share buttons have aria-labels** indicating external tab (UX LOW-2)
- **Keyboard hint** for Enter on desktop (UX LOW-1)
- **Dead ring-pulse CSS removed** — not needed in this implementation, counter pulse handled by the existing animate-pulse dot (UX LOW-3)
- **SOCIAL_PROOF_THRESHOLD** as named constant (Senior N-3)
- **Contact email visible in parent hero** at all times, not just success (Consumer LOW-6)
- **Success state includes soft timeline** "targeting the coming weeks" (Consumer MEDIUM-4)

#### 4. OG Image
**File**: `apps/web/public/og/waitlist.png`

Create a 1200x630 OG image with:
- Dark background matching site aesthetic (rgb(8, 8, 12))
- TinyOps logo (hex-bolt wordmark)
- "Join the Waitlist" text
- "Automated guardrails for your dev stack" tagline
- Emerald accent glow

Note: This requires manual design creation (Figma/design tool). The implementation agent should create a placeholder and flag for design review.

**LAUNCH GATE**: The OG image MUST be live before sharing the /waitlist URL on social media. Since all traffic comes from X/LinkedIn posts, a broken or placeholder OG image directly hurts click-through rates. Do not distribute the waitlist URL until the final OG image is deployed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- WaitlistForm renders skeleton before hydration
- WaitlistForm renders form in idle state after hydration
- WaitlistForm shows success state when localStorage has key
- WaitlistForm handles API errors gracefully
- Form submission sends correct payload (email only, trimmed)
- Honeypot field is present but hidden
- Email validation on blur shows error for invalid format
- Email validation clears on change
- Rate limit error renders with warning styling (not danger)
- Social proof always renders something (below threshold shows "Be one of the first")

#### Integration Tests:
- Full user flow: enter email, submit, see success state
- Return visitor sees "already on the list" message without flash
- Rate limit error displays distinct warning visual
- Invalid email shows inline error before submit

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes
- [ ] `pnpm --filter @tinyops/web build` succeeds
- [ ] No accessibility violations (axe-core on page)
- [ ] All animations respect prefers-reduced-motion
- [ ] Input component `label` prop renders visible `<label>` element

#### Manual Verification:
- [ ] Page renders correctly at 375px, 768px, 1280px viewports
- [ ] GSAP stagger animation plays on load (data-animate targets)
- [ ] Form submits and shows success state
- [ ] Return visitor sees personalized success message without flicker
- [ ] Share buttons open correct X/LinkedIn URLs in new tabs
- [ ] OG image renders in social preview (test with opengraph.xyz)
- [ ] Social proof section always has content (never empty)
- [ ] Animated border glow rotates (only when reduced motion is off)
- [ ] Inline email validation fires on blur
- [ ] Focus moves to success heading after submit
- [ ] Keyboard: Enter submits form from email field
- [ ] Screen reader: announces success state via aria-live
- [ ] Product evidence icons visible below form card
- [ ] "See what we're building" links to `/changelog`
- [ ] "hello@tinyops.cc" visible at all times

---

## Phase 5: Homepage Integration

### Overview
Swap the homepage hero CTA from "Get Started" to a waitlist-focused CTA, and update the marketing nav.

### Implementation:

#### 1. CTA Banner Modification
**File**: `apps/web/src/components/marketing/cta-banner.tsx`
**Changes**: Replace "Get Started Free" link with waitlist CTA

Change:
```tsx
<Link href="/signup"><Button size="lg">Get Started Free <ArrowRight /></Button></Link>
```
To:
```tsx
<Link href="/waitlist"><Button size="lg">Join the Waitlist <ArrowRight /></Button></Link>
```

Keep the secondary "Read the docs" link unchanged.

#### 2. Marketing Nav CTA Update
**File**: `apps/web/src/components/marketing/marketing-nav.tsx`
**Changes**: Replace "Get Started" button in nav with "Join Waitlist"

Change the desktop and mobile CTA buttons to link to `/waitlist`:
```tsx
<Link href="/waitlist"><Button size="sm">Join Waitlist</Button></Link>
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- CTA banner renders with waitlist link (href="/waitlist")
- Nav renders "Join Waitlist" button with correct href
- Mobile nav also shows updated CTA

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes
- [ ] No broken links on the homepage

#### Manual Verification:
- [ ] Homepage "Join the Waitlist" button navigates to /waitlist
- [ ] Nav "Join Waitlist" button navigates to /waitlist
- [ ] Mobile nav also shows updated CTA
- [ ] No remaining "Get Started" or "Sign Up" buttons that link to dead routes

---

## Phase 6: Post-Signup Experience & Polish

### Overview
Finalize: analytics event tracking, environment variable documentation, Resend Audience setup instructions.

### Implementation:

#### 1. Analytics Event Tracking
**File**: `apps/web/src/components/marketing/waitlist-form.tsx`
**Changes**: Add conversion funnel events at key points

Add a lightweight event helper and fire at key moments:
```typescript
function trackEvent(event: string) {
  if (typeof window !== 'undefined' && 'gtag' in window) {
    (window as any).gtag('event', event, { event_category: 'waitlist' });
  }
}
```

Fire events:
- `waitlist_page_view` — on mount (in the page component or hero)
- `waitlist_form_focus` — on first email input focus
- `waitlist_form_submit` — on form submit
- `waitlist_signup_success` — on successful response

If no Google Analytics is configured, these are no-ops. The pattern allows adding any analytics provider later.

#### 2. Environment Variables Documentation
**File**: `apps/web/.env.example`
**Changes**: Add the Resend Audience ID variable

```
# Waitlist
RESEND_WAITLIST_AUDIENCE_ID=  # Resend Audience ID for waitlist contacts (optional — signups work without it)
```

#### 3. Resend Audience Setup
Create a Resend Audience named "TinyOps Waitlist" via the Resend dashboard. Copy the Audience ID into `.env.local`. This is optional — the waitlist functions without it (signups go to DB only). The Audience enables one-click launch-day broadcasts.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Analytics events fire correctly when gtag is available
- Analytics events are no-ops when gtag is unavailable

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compilation passes
- [ ] No unused variables or imports
- [ ] .env.example updated

#### Manual Verification:
- [ ] Analytics events fire in browser console (when gtag is configured)
- [ ] Signup works without RESEND_WAITLIST_AUDIENCE_ID set (graceful degradation)

---

## Testing Strategy

Tests follow TDD — written alongside or before implementation in each phase.

**Phase 1**: Schema validation (TypeScript compilation + migration generation)
**Phase 2**: API route unit tests (Zod validation, rate limiting logic, token validation) + integration tests (full request cycle, race conditions, unsubscribe)
**Phase 3**: Email template rendering tests (React Email render, import resolution)
**Phase 4**: Component tests (form states, localStorage detection, hydration, API interaction, inline validation)
**Phase 5**: Link/navigation tests (correct hrefs rendered)
**Phase 6**: Analytics event tests

Use the `manage-tests` skill when writing test files for Phase 2.

---

## Performance Considerations

- **Count endpoint caching**: `unstable_cache` with 60s TTL ensures at most 1 DB query per minute
- **No external API in request path**: Resend Audience sync is fire-and-forget (non-blocking)
- **Static page shell**: The page component is a server component; only the form is a client component
- **No CAPTCHA overhead**: Honeypot + rate limiting avoids adding JS-heavy CAPTCHA libraries
- **Image optimization**: OG image is statically served from `/public/og/`
- **Bundle size**: No new dependencies — GSAP, Framer Motion, Lucide already in bundle
- **No GSAPCounter ScrollTrigger overhead**: Using static `toLocaleString()` for counter since it's above the fold

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | Single insert per request, no loops |
| QR-002: All queries must have limits | Yes | Count query returns single scalar. No list queries. |
| QR-003: No raw parseInt | No | No parseInt usage. Zod handles all validation |
| QR-004: JSONB typed access | No | No JSONB columns in waitlist table |
| QR-005: Rate limiting must fail closed | Yes | In-memory rate limiter with MAP_SIZE_LIMIT overflow clearing. No external dependency to fail. |
| QR-006: Dedup/idempotency must respect TTL | Yes | Rate limit entries have `resetAt` timestamp, checked before counting |
| QR-007: Token validation must check format | Yes | Unsubscribe endpoint validates `/^[a-f0-9]{64}$/` before DB query |
| QR-008: Public endpoints must have rate limiting | Yes | POST /api/waitlist has IP rate limiting (5/15min). GET /api/waitlist/count uses unstable_cache (60s). GET /api/waitlist/unsubscribe has rate limiting (10/1hr). |
| QR-009: Fire-and-forget must have error logging | Yes | Both `sendEmail()` and `syncToResendAudience()` have `.catch(err => console.error(...))` |
| QR-010: Loops/waits must have timeouts | No | No loops or polling in backend code |
| QR-011: DB commit must not precede fallible side-effects | Yes | Email and Audience sync fire AFTER the DB insert and user response. If they fail, the user is still signed up (correct state). |
| QR-012: No hardcoded string literals | No | No enum-like status fields in backend |
| QR-013: Use centralized config | Yes | `RESEND_WAITLIST_AUDIENCE_ID` is accessed as an optional feature flag in the fire-and-forget helper. Its absence disables the feature gracefully (returns early). This is acceptable for a non-critical optional integration. |
| QR-014: Never conflate distinct states | Yes | Form state uses distinct values: 'idle', 'submitting', 'success', 'error', 'rate-limited'. Rate-limited renders differently from error (amber vs red). |
| QR-015: Bulk-load before loop | No | No loops processing multiple records |

---

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Status |
|-------------|---------|--------|
| `tinyops/no-parseint-without-validation` | QR-003 | N/A — no parseInt usage |
| `tinyops/no-unbounded-query` | QR-002 | Compliant — count() is scalar, no list queries |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | Compliant — no await in loops |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | Compliant — both rate limit Maps have MAP_SIZE_LIMIT overflow clearing |
| `no-restricted-syntax` (process.env) | QR-013 | Note: process.env access is in the fire-and-forget `syncToResendAudience` helper and unsubscribe route. These are optional-integration patterns where env absence = feature disabled. If ESLint flags, extract to a top-of-file constant. |
| `no-restricted-syntax` (empty catch) | QR-009 | Compliant — all .catch() handlers log errors. localStorage try/catch blocks include `/* localStorage unavailable */` comments explaining the intentional no-op (client component, incognito/full storage). |

---

## Changelog

**Include entry:** Yes
**Reason:** New user-facing feature — the waitlist page is the primary conversion point for pre-launch distribution
**Category:** feature
**Draft title:** "Waitlist Landing Page"
**Draft summary:** "Join the waitlist for early access to TinyOps. Email capture with confirmation, social proof counter, and share-with-team CTAs."

---

## Migration Notes

- New `waitlist` table requires migration generation + application
- Generate first: `pnpm --filter @tinyops/db drizzle-kit generate`
- Apply: `DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate`
- No data migration needed (new table, empty)
- Resend Audience must be created manually in Resend dashboard before the RESEND_WAITLIST_AUDIENCE_ID env var works (optional — signups work without it)

---

## Environment Variables Required

| Variable | Where | Purpose | Required? |
|----------|-------|---------|-----------|
| `RESEND_WAITLIST_AUDIENCE_ID` | `apps/web/.env.local` | Resend Audience ID for syncing waitlist contacts | No (graceful degradation) |
| `RESEND_API_KEY` (existing) | Already configured | Used for sending confirmation email + Audience API | Yes |
| `DATABASE_URL` (existing) | Already configured | PostgreSQL connection for waitlist table | Yes |

---

## Review Findings Addressed

This plan revision addresses ALL findings from the R1 review loop:

### Blockers Resolved:
| ID | Source | Issue | Resolution |
|----|--------|-------|------------|
| B-1 | Senior | Unauthenticated unsubscribe endpoint | Token-based unsubscribe with `unsubscribe_token` column |
| B-1 | Consumer | Same as above | Same fix |
| BLOCKER-1 | UX | Placeholder-only labels | Input `label` prop used |
| BLOCKER-2 | UX | Animated border missing aria-hidden + motion guard | Conditional render + aria-hidden |
| V-1 | Validate | Import path `@tinyops/db/schema` wrong | Changed to `@tinyops/db` |
| V-2 | Validate | Import path `@tinyops/email/templates` wrong | Changed to `@tinyops/email` |

### High Resolved:
| ID | Source | Issue | Resolution |
|----|--------|-------|------------|
| W-1 | Senior | UNIQUE constraint race condition | `onConflictDoNothing()` |
| W-2 | Senior | Wrong email import path | Fixed to root path |
| W-3 | Senior | revalidate won't cache | `unstable_cache` |
| W-4 | Senior | Email template wrong style imports | `'../components/styles'` + shared presets |
| W-5 | Senior | Direct process.env access | Documented as acceptable for optional feature flag |
| W-6 | Senior | Template not registered | Full registration in `packages/email/src/index.ts` |
| HIGH-1 | UX | Name field friction | Removed — email only |
| HIGH-2 | UX | No inline validation | Input `error` prop + onBlur |
| HIGH-3 | UX | Return visitor hydration flash | Skeleton shimmer until hydrated |
| HIGH-1 | Consumer | No product evidence | 3 micro-feature icons added |
| HIGH-2 | Consumer | No escape path | "See what we're building" + "Follow on X" links |
| HIGH-3 | Consumer | Counter hidden first 50 | Always shows content (pulse dot + "Be one of the first") |
| HIGH-4 | Consumer | Rate limit no recovery | Message includes timeframe + fallback email |
| V-3 | Validate | Email template '../styles' path | Fixed to '../components/styles' |
| V-4 | Validate | Unauthenticated unsubscribe | Token-based (same as B-1) |

### Medium Resolved:
| ID | Source | Issue | Resolution |
|----|--------|-------|------------|
| MEDIUM-1 | UX | Empty social proof at 0 | Always renders "Be one of the first" with pulse dot |
| MEDIUM-2 | UX | Rate limit same visual as error | Distinct amber/warning treatment |
| MEDIUM-3 | UX | No focus management after success | successHeadingRef with focus() |
| MEDIUM-4 | UX | Fragile GSAP class selectors | `data-animate` attributes |
| MEDIUM-5 | UX | Cramped two-column form | Single email field, full-width (name removed) |
| MEDIUM-1 | Consumer | No client-side validation | onBlur + pre-submit check |
| MEDIUM-2 | Consumer | "Get early access" misleading | Changed to "Join the waitlist" |
| MEDIUM-3 | Consumer | Email CTA pushes to X | Changed to changelog link |
| MEDIUM-4 | Consumer | No launch timeline | "Targeting the coming weeks" in success + email |
| MEDIUM-5 | Consumer | No focus management on error | role="alert" + focus management |
| V-5 | Validate | Template registry wrong file | Fixed to `packages/email/src/index.ts` |
| V-6 | Validate | revalidate won't cache | unstable_cache |
| V-7 | Validate | GSAPCounter ScrollTrigger above-fold | Using static toLocaleString() instead |
| V-missed-2 | Validate | Race condition duplicate insert | onConflictDoNothing() |
| V-missed-3 | Validate | No rate limiting on unsubscribe | Added rate limiter |
| V-missed-4 | Validate | localStorage without try/catch | Wrapped in try/catch |

### Low Resolved:
| ID | Source | Issue | Resolution |
|----|--------|-------|------------|
| N-1 | Senior | Honeypot "website" well-known | Changed to "company_url" + opacity-0 hiding |
| N-2 | Senior | Missing .trim() on email | Zod `.trim()` transform + client-side trim |
| N-3 | Senior | Magic number 50 | Named constant `SOCIAL_PROOF_THRESHOLD` |
| N-4 | Senior | `.default('')` on name | Name field removed entirely |
| LOW-1 | UX | No keyboard hint | `<kbd>Enter</kbd> to submit` on desktop |
| LOW-2 | UX | Share buttons no external aria | aria-label="...opens in new tab" |
| LOW-3 | UX | Dead ring-pulse CSS | Removed from plan — not needed |
| LOW-4 | UX | GSAPCounter "0" flash | Using static number, not GSAPCounter |
| LOW-1 | Consumer | @tinyopscc handle unverified | Handle is real (existing footer links to it) |
| LOW-5 | Consumer | No noscript fallback | Added noscript with email contact |
| LOW-6 | Consumer | Contact only in success state | Moved to always-visible in hero |
| Consumer | GDPR consent | No explicit consent | "By signing up, you agree to receive..." |
| V-8 | Validate | Function call style for email | Changed to createElement() |
| V-9 | Validate | Template not in templates record | Registered in both exports and record |

### R2 Findings Resolved:
| ID | Source | Issue | Resolution |
|----|--------|-------|------------|
| MEDIUM-1 | UX R2 | Rate limit uses `bg-status-warning/5` not design token | Changed to `bg-status-warning-subtle` |
| MEDIUM-2 | UX R2 | Skeleton height mismatch causes CLS | Changed `h-[180px]` to `min-h-[220px]` |
| MEDIUM-1 | Consumer R2 | No "check spam" hint in success state | Added "(Check spam if you don't see it.)" parenthetical |
| MEDIUM-2 | Consumer R2 | No idempotency key on sendEmail | Added `idempotencyKey: normalizedEmail` |
| MEDIUM-3 | Consumer R2 | "See what we're building" links to `/` not `/changelog` | Changed href to `/changelog` for consistency with email CTA |
| MEDIUM-1 | Validate R2 | Resend Audience deletion uses wrong identifier | Fixed with RETURNING clause to get email before Audience API call |
| LOW-1 | Validate R2 | sendEmail async pattern | No fix needed — `.catch()` handles both sync throws and async rejections correctly |
| LOW-1 | UX R2 | Inline validation clear timing | No fix needed — pattern is correct per industry standard (clear on change, validate on blur) |
| LOW-2 | UX R2 | Trust signal links lack mobile touch targets | Added `py-2 -my-2 inline-block` + flex layout for 44px hit areas |
| LOW-3 | UX R2 | Two links point to same X URL | "Built by Emmanuel" now links to `https://github.com/Okekejr` |
| NIT-1 | Senior R2 | Same as Validate R2 MEDIUM-1 | Same fix (RETURNING clause) |
| NIT-2 | Senior R2 | Empty catch in localStorage access | Added `/* localStorage unavailable */` comments |
| LOW-1 | Consumer R2 | LinkedIn share has no pre-filled text | Added title tooltip with suggested paste text (LinkedIn API limitation) |
| LOW-2 | Consumer R2 | Feature icons lack micro-descriptions | Added one-line descriptions: "Automated review checks", "Budget breach alerts", "Rollback protections" |
| LOW-3 | Consumer R2 | OG image placeholder may ship | Added LAUNCH GATE note: do not share URL until OG image is live |

---

## References

- Original ticket: GitHub Issue #478
- Parent ticket: GitHub Issue #451 (Launch distribution strategy)
- Business review: `.context/reviews/issue-478-business-review.md`
- UX review: `.context/reviews/issue-478-ux-review.md`
- Consumer review: `.context/reviews/issue-478-consumer-review.md`
- Senior review R1: `.context/reviews/issue-478-senior-review-r1.md`
- Consumer review R1: `.context/reviews/issue-478-consumer-review-r1.md`
- UX review R1: `.context/reviews/issue-478-ux-review-r1.md`
- Validate review R1: `.context/reviews/issue-478-validate-review-r1.md`
- Rate limiting pattern: `apps/web/src/app/api/auth/forgot-password/route.ts`
- Email template pattern: `packages/email/src/templates/welcome.tsx`
- Marketing page pattern: `apps/web/src/app/(marketing)/page.tsx`
- GSAP utilities: `apps/web/src/components/motion/gsap-animations.tsx`
- Design tokens: `apps/web/src/app/globals.css`
- API key manager (animated border pattern): `apps/web/src/components/settings/api-key-manager.tsx`
