## AI Context Summary

- **Purpose**: Fix frontend performance gaps — add HTTP cache headers, eliminate pricing page layout shift, move inline keyframes to CSS
- **Use When**: Implementing issue #503 performance fixes
- **Key Components**: changelog API route, waitlist API route, pricing page, TextGradient, InfiniteMarquee
- **Critical Dependencies**: Next.js App Router, Vercel CDN (respects Cache-Control), BillingStatusProvider context
- **Common Patterns**: Response headers on route handlers, server/client component split, Tailwind + globals.css for styles
- **Related Files**: `apps/web/src/app/api/changelog/latest/route.ts`, `apps/web/src/app/api/waitlist/count/route.ts`, `apps/web/src/app/(marketing)/pricing/page.tsx`, `apps/web/src/components/motion/text-gradient.tsx`, `apps/web/src/components/motion/infinite-marquee.tsx`

# Frontend Performance & Caching Fixes — Implementation Plan

**Issue**: #503 — [GAP] Performance and caching gaps: missing HTTP cache headers, aggressive polling, bundle concerns
**Branch**: `feature/issue-503`

## Skills To Be Used

- **manage-tests**: Use in Phase 3 for verifying cache headers and component rendering

## Overview

Fix 4 real performance gaps identified in issue #503. Two additional items (activity feed circuit breaker, useGitHubRepos instability) are false positives — already solved in code — and will be closed with comments.

## Current State Analysis

### Key Discoveries:

- `apps/web/src/app/api/changelog/latest/route.ts:3` — Uses `force-static` which makes Next.js pre-render at build time, but the response has NO explicit `Cache-Control` header. Vercel's CDN will serve from its edge cache, but downstream browsers/proxies get no caching directive.
- `apps/web/src/app/api/waitlist/count/route.ts:7-13` — `unstable_cache` with 60s revalidation handles server-side deduplication, but every unique browser request still hits the serverless function. No HTTP-level caching.
- `apps/web/src/app/(marketing)/pricing/page.tsx:1` — Entire 465-line page is `'use client'`. The `useBillingStatus()` context (line 23) loads async, causing CTA buttons to render skeleton → final state. Layout shift visible on slower connections.
- `apps/web/src/components/motion/text-gradient.tsx:18-27` — `dangerouslySetInnerHTML` injects `<style>` with `@keyframes gradient-shift` on every render. Used in 1 place (cta-banner.tsx).
- `apps/web/src/components/motion/infinite-marquee.tsx:22-30` — Same pattern for `@keyframes marquee-scroll`. Used in 1 place (integration-grid.tsx). Also injects a second `<style>` block for reduced-motion media query.
- `apps/web/src/hooks/use-activity-feed.ts:80-89` — Already has `consecutiveErrorsRef`, pauses after 5 errors, sets `isStale` state. `usePollingInterval` (line 111) has exponential backoff (doubles interval after 3 errors, caps at 60s).
- `apps/web/src/hooks/use-github-repos.ts:78` — `fetchRepos` is `useCallback(..., [])` — stable reference. The search effect (line 111) correctly cleans up the debounce timer.
- No `.module.css` files exist in the project. All styling is Tailwind + `globals.css`. Keyframes should go in `globals.css`.

## What We're NOT Doing

- Adding service worker or offline caching
- Refactoring polling hooks (they already work correctly)
- Converting the entire marketing site to static generation
- Adding bundle analysis tooling
- Touching `useGitHubRepos` or `useActivityFeed` logic

## Implementation Approach

Four targeted changes, ordered by impact:

1. **Cache headers** (highest ROI, 2 one-line changes)
2. **Pricing page SSR split** (eliminates layout shift, moderate refactor)
3. **CSS keyframe extraction** (removes `dangerouslySetInnerHTML`, improves hygiene)
4. **Close false positives** (update issue with evidence)

---

## Phase 1: Add Cache-Control Headers to API Routes

### Overview
Add explicit HTTP `Cache-Control` headers so Vercel's CDN and browsers cache responses appropriately. This eliminates redundant serverless function invocations on every marketing page load.

### Implementation:

#### 1. Changelog Latest Route
**File**: `apps/web/src/app/api/changelog/latest/route.ts`
**Changes**: Return `Response` with explicit cache headers. Changelog data changes infrequently (weekly at most).

> **Note**: This route uses `force-static`, meaning Vercel already serves it from edge cache with aggressive CDN headers. The explicit `Cache-Control` is retained for: (a) browser-level caching on non-Vercel environments, (b) documenting caching intent in code, (c) downstream proxy compatibility.

```typescript
import { getLatestEntry } from '@/lib/changelog';

export const dynamic = 'force-static';

export async function GET() {
  const entry = await getLatestEntry();

  if (!entry) {
    return Response.json(null, {
      headers: {
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    });
  }

  const { body: _body, ...meta } = entry;
  return Response.json(meta, {
    headers: {
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
```

**Rationale**: `s-maxage=3600` — CDN serves cached for 1 hour. `stale-while-revalidate=86400` — serve stale for up to 24h while revalidating in background. This matches the low-change frequency of changelog entries.

#### 2. Waitlist Count Route
**File**: `apps/web/src/app/api/waitlist/count/route.ts`
**Changes**: Add cache headers to the successful response. Keep the `unstable_cache` for server-side dedup (it still reduces DB hits across concurrent requests within the same serverless instance).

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
  try {
    const totalCount = await getCachedCount();
    return NextResponse.json(
      { count: totalCount },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      },
    );
  } catch (err) {
    console.error('[waitlist] Count query failed', { err });
    return NextResponse.json({ count: null }, { status: 500 });
  }
}
```

**Rationale**: `s-maxage=300` — CDN caches for 5 minutes (count changes slowly). `stale-while-revalidate=600` — serve stale for up to 10 more minutes while refreshing.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Changelog route: verify response includes `Cache-Control` header with correct value
- Changelog route: verify `null` response also includes cache header
- Waitlist route: verify successful response includes `Cache-Control` header
- Waitlist route: verify error response does NOT include cache header (don't cache errors)

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] TypeScript compilation passes
- [ ] Responses include correct `Cache-Control` headers (verifiable via curl against dev server)

#### Manual Verification:
- [ ] `curl -I localhost:3000/api/changelog/latest` shows `cache-control: public, s-maxage=3600, stale-while-revalidate=86400`
- [ ] `curl -I localhost:3000/api/waitlist/count` shows `cache-control: public, s-maxage=300, stale-while-revalidate=600`
- [ ] Marketing pages still display changelog pill and waitlist count correctly

---

## Phase 2: Fix Pricing Page Layout Shift

### Overview
Add fixed-height CTA containers to the existing pricing page to eliminate layout shift. The page remains `'use client'` (it already lives inside `OptionalBillingProvider` via the pricing layout) — no server/client restructuring needed since the layout is already a client boundary.

> **Design decision**: The pricing `layout.tsx` already wraps children in `PricingProviders` (a client component using `OptionalBillingProvider`). A server component page.tsx wrapper would provide zero SSR benefit — the entire tree is already inside a client boundary. The actual CLS fix is fixed-height button containers and refined skeleton states.

### Architecture (minimal change):

```
pricing/layout.tsx (Server — already exports metadata)
├── PricingProviders (Client — OptionalBillingProvider)
│   └── pricing/page.tsx (Client — unchanged except CTA containers)
│       ├── Fixed-height CTA slots (h-12 free hero, h-9 paid cards)
│       ├── Dimmed full-button skeleton (not thin bar)
│       └── Graceful degradation: unauthenticated → immediate default CTA
```

### Implementation:

#### 1. Add Fixed-Height CTA Containers
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Changes**: Wrap each CTA button area in a fixed-height container. Update skeleton styling from thin bar to dimmed full-button.

**Free tier hero CTA (around line 152-170)**:
```typescript
{/* Fixed-height container prevents CLS */}
<div className="flex flex-col gap-2">
  <div className="h-12 flex items-center">
    {billingLoading && billingStatus === null ? (
      <Button variant="primary" size="lg" className="text-base px-8 h-12 opacity-40 animate-pulse pointer-events-none" aria-busy="true" aria-label="Loading plan information">
        Get started free
      </Button>
    ) : billingResolved && currentPlan === 'free' ? (
      <Button variant="secondary" size="lg" className="text-base px-8 h-12" disabled>
        Current Plan
      </Button>
    ) : !currentPlan ? (
      <Link href="/waitlist">
        <Button variant="primary" size="lg" className="text-base px-8 h-12 shadow-xl shadow-accent/15">
          Get started free
        </Button>
      </Link>
    ) : (
      <Button variant="secondary" size="lg" className="text-base px-8 h-12" disabled>
        Included
      </Button>
    )}
  </div>
  <p className="text-xs text-content-secondary">No credit card required</p>
</div>
```

**Paid plan CTAs (around line 254-277)**:
```typescript
{/* Fixed-height container prevents CLS — h-9 matches Button size="md" */}
<div className="h-9">
  {billingLoading && billingStatus === null ? (
    <Button variant={ctaVariant} size="md" className="w-full opacity-40 animate-pulse pointer-events-none" aria-busy="true" aria-label="Loading plan information">
      {plan.cta}
    </Button>
  ) : plan.id === 'business' && !isCurrent ? (
    <a href="mailto:hello@tinyops.cc?subject=TinyOps%20Business%20Plan">
      <Button variant={ctaVariant} size="md" className="w-full">{ctaLabel}</Button>
    </a>
  ) : (
    <Button
      variant={ctaVariant}
      size="md"
      className={cn('w-full', billingResolved && !stripeConfigured && 'pointer-events-none opacity-60')}
      disabled={ctaDisabled}
      loading={loading === plan.id}
      onClick={() => {
        if (!ctaDisabled) {
          handleUpgrade(plan.id as Exclude<PlanType, 'free'>);
        }
      }}
    >
      {ctaLabel}
    </Button>
  )}
</div>
```

**Key UX decisions:**

1. **Fixed-height containers** (`h-12` for free hero, `h-9` for paid cards): The button slot never changes height regardless of loading/resolved/error state. Zero CLS. Heights match actual Button component sizes: `size="lg"` with explicit `h-12` override on free hero, `size="md"` renders as `h-9` for paid cards.

2. **Dimmed full-button skeleton** (not thin bar): The loading state renders the actual button text (e.g., "Get started free") at reduced opacity with `animate-pulse`. This matches what Stripe does — the skeleton IS the button shape, just dimmed. Users see a plausible CTA immediately, which resolves to full opacity when billing loads.

3. **Graceful degradation for unauthenticated users**: `OptionalBillingProvider` calls `getBillingStatus()` which returns null/401 for unauthenticated visitors. When this resolves (`billingStatus === null`, `loading === false`), the condition `!currentPlan` is true, showing "Get started free" / plan CTAs immediately. The skeleton flash is brief (~100-300ms for the single fetch to fail). For most unauthenticated visits this is imperceptible.

4. **No metadata changes**: The existing `pricing/layout.tsx` already exports correct metadata (`title: 'Pricing — TinyOps'`). No duplication needed.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- Pricing page renders without crashing
- CTA buttons render in fixed-height containers (h-12 / h-9)
- Skeleton state shows dimmed button with correct label text (not a thin bar)
- When `billingStatus === null` and `loading === false`, default CTAs show immediately
- "Billing being set up" notice renders when `stripeConfigured === false`
- "Billing being set up" notice does NOT render when `stripeConfigured === true`

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes
- [ ] TypeScript compilation passes
- [ ] No hydration mismatch warnings in dev console

#### Manual Verification:
- [ ] Load `/pricing` with slow 3G throttling — no visible layout shift (CTA area stays same height)
- [ ] Billing toggle (monthly/annual) still works
- [ ] Upgrade buttons work when authenticated
- [ ] FAQ accordion still expands/collapses
- [ ] "Billing being set up" notice appears when stripe not configured
- [ ] Unauthenticated visit shows "Get started free" with minimal/no skeleton flash

---

## Phase 3: Move Static Keyframes to globals.css

### Overview
Replace `dangerouslySetInnerHTML` style injection with keyframes defined in `globals.css`. This eliminates runtime DOM mutations, prevents duplicate style tags, and removes the `dangerouslySetInnerHTML` XSS surface.

### Implementation:

#### 1. Add Keyframes to globals.css
**File**: `apps/web/src/app/globals.css`
**Changes**: Add keyframe definitions inside the existing `@layer utilities` block (before its closing brace, around line 300) for consistency with existing keyframes like `shimmer`, `breathe`, `float-slow`, and `pulse-ring` which are already defined there.

```css
/* Inside @layer utilities { ... } — add before closing brace */
@keyframes gradient-shift {
  0%, 100% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
}

@keyframes marquee-scroll {
  from { transform: translateX(0); }
  to { transform: translateX(-50%); }
}
```

> **Note**: The file already contains 8+ keyframe definitions. Names `gradient-shift` and `marquee-scroll` do not conflict with any existing animations (`shimmer`, `breathe`, `float-slow`, `float-delayed`, `pulse-ring`, `progress-slide`, `dataPulse`, `deletion-pulse`, `shake`, `score-pulse`, `rotate-border`, `freshness-pulse-fade`).

#### 2. Simplify TextGradient Component
**File**: `apps/web/src/components/motion/text-gradient.tsx`
**Changes**: Remove the `<style>` tag with `dangerouslySetInnerHTML`. Remove `'use client'` directive — this component uses no hooks, state, effects, or event handlers; it can be a server component (inline `style` props work in server components). The `animation` property references `gradient-shift` by name from `globals.css`.

```typescript
interface TextGradientProps {
  children: React.ReactNode;
  className?: string;
  from?: string;
  to?: string;
}

export function TextGradient({
  children,
  className,
  from = 'rgb(var(--emerald-4))',
  to = 'rgb(var(--emerald-7))',
}: TextGradientProps) {
  return (
    <span
      className={className}
      style={{
        backgroundImage: `linear-gradient(90deg, ${from}, ${to}, ${from})`,
        backgroundSize: '200% 100%',
        backgroundClip: 'text',
        WebkitBackgroundClip: 'text',
        WebkitTextFillColor: 'transparent',
        color: 'transparent',
        animation: 'gradient-shift 4s ease infinite',
      }}
    >
      {children}
    </span>
  );
}
```

#### 3. Simplify InfiniteMarquee Component
**File**: `apps/web/src/components/motion/infinite-marquee.tsx`
**Changes**: Remove both `<style>` tags. Remove `'use client'` directive — this component uses no hooks, state, effects, or browser-only APIs (Tailwind `hover:` is pure CSS, works in server components). The `marquee-scroll` keyframe and `prefers-reduced-motion` rule move to `globals.css`. Update the generic `aria-label` to accept a descriptive label via prop.

```typescript
interface InfiniteMarqueeProps {
  children: React.ReactNode;
  speed?: number;
  direction?: 'left' | 'right';
  pauseOnHover?: boolean;
  className?: string;
  'aria-label'?: string;
}

export function InfiniteMarquee({
  children,
  speed = 30,
  direction = 'left',
  pauseOnHover = true,
  className,
  'aria-label': ariaLabel = 'Scrolling content',
}: InfiniteMarqueeProps) {
  const animationDirection = direction === 'left' ? 'normal' : 'reverse';

  return (
    <div
      className={`overflow-hidden ${className ?? ''}`}
      aria-label={ariaLabel}
    >
      <div
        className={`flex w-max ${pauseOnHover ? 'hover:[animation-play-state:paused]' : ''}`}
        style={{
          animation: `marquee-scroll ${speed}s linear infinite`,
          animationDirection,
        }}
        data-reduced-motion="reduce"
      >
        <div className="flex shrink-0">{children}</div>
        <div className="flex shrink-0" aria-hidden="true">
          {children}
        </div>
      </div>
    </div>
  );
}
```

> **Note**: The caller in `integration-grid.tsx` should pass `aria-label="Integration logos"` for screen reader clarity.

#### 4. Add reduced-motion rule to globals.css
**File**: `apps/web/src/app/globals.css`
**Changes**: Add the media query for reduced motion alongside the existing reduced-motion blocks (the file already has 9+ `prefers-reduced-motion` blocks for other animations like shimmer, float, pulse, shake). Place near the other animation utility rules (after line 300, outside `@layer utilities`).

```css
@media (prefers-reduced-motion: reduce) {
  [data-reduced-motion="reduce"] {
    animation-play-state: paused !important;
  }
}
```

> **Note**: This follows the existing pattern in the file where each animation's reduced-motion override lives near its utility class definition (e.g., `.animate-shake` has its own reduced-motion block at line 377-384).

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `TextGradient` renders children correctly
- `TextGradient` applies `animation: 'gradient-shift 4s ease infinite'` style
- `TextGradient` does NOT render any `<style>` tags
- `InfiniteMarquee` renders children (duplicated for seamless loop)
- `InfiniteMarquee` does NOT render any `<style>` tags
- `InfiniteMarquee` applies correct animation speed and direction via inline style
- `InfiniteMarquee` accepts custom `aria-label` prop

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/web build` passes (confirms server component compatibility — no `'use client'`)
- [ ] No `dangerouslySetInnerHTML` in either motion component (`grep -r "dangerouslySetInnerHTML" apps/web/src/components/motion/`)
- [ ] No `'use client'` in either motion component (`grep -r "use client" apps/web/src/components/motion/`)
- [ ] TypeScript compilation passes
- [ ] `globals.css` contains `@keyframes gradient-shift` and `@keyframes marquee-scroll`

#### Manual Verification:
- [ ] Gradient text animation works on CTA banner (homepage)
- [ ] Marquee animation works on integration grid
- [ ] Animation pauses on hover (marquee)
- [ ] Animation pauses with `prefers-reduced-motion: reduce` enabled
- [ ] No duplicate `<style>` tags in DOM inspector
- [ ] No console errors about server/client mismatch

---

## Phase 4: Close False Positives with Evidence

### Overview
Update issue #503 checklist to mark two items as already-solved, with code references as evidence.

### Implementation:

#### 1. Comment on Issue #503
Post a comment explaining:

**Activity feed circuit breaker (already implemented):**
- `use-activity-feed.ts:80` — `consecutiveErrorsRef` tracks consecutive failures
- `use-activity-feed.ts:84-87` — After 5 failures: sets `isStale`, pauses polling, shows error message
- `use-polling-interval.ts:29-32` — Exponential backoff: `Math.min(intervalMs * 2^(errors-2), 60_000)`
- `use-polling-interval.ts:51` — Skips execution when tab is hidden
- `use-activity-feed.ts:119-128` — Listens for `connection-retry` event to resume

**useGitHubRepos "unstable callback" (false positive):**
- `use-github-repos.ts:78` — `fetchRepos` is `useCallback(async (...) => {...}, [])` — empty deps = stable reference
- `use-github-repos.ts:113` — The `useEffect` cleanup properly clears the debounce timer
- `use-github-repos.ts:70` — `slowTimerRef` is cleared in the `finally` block

#### 2. Update Issue Checklist
Check off the two items as resolved (no code change needed).

### Success Criteria:

#### Automated Verification:
- [ ] N/A — no code changes

#### Manual Verification:
- [ ] Issue #503 comment posted with evidence
- [ ] Checklist items marked as complete

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Test Type | What's Verified |
|-------|-----------|-----------------|
| 1 | Integration | Cache headers present on API responses |
| 2 | Unit + Manual | CTA components render correctly per billing state; no layout shift |
| 3 | Unit | Components render without `<style>` tags; animations still work |
| 4 | N/A | Documentation only |

## Performance Considerations

- **Phase 1**: Reduces Vercel serverless function invocations by ~95% for marketing page API calls (CDN serves cached). Browser-level caching means repeat visitors get instant responses.
- **Phase 2**: Fixed-height containers eliminate CLS without architectural changes. Dimmed full-button skeletons provide instant perceived layout stability. No new components, no new JS bundles.
- **Phase 3**: Eliminates 3 runtime `<style>` DOM insertions per page load. Keyframes are parsed once in the stylesheet. Removing `'use client'` from `TextGradient` and `InfiniteMarquee` means these components ship zero client JS — they render as static HTML with CSS animations.
- **Net impact**: Marketing pages load faster (fewer network requests), pricing page has zero CLS, motion components become server-rendered (smaller client bundle).

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No loops in these changes |
| QR-002: All queries must have limits | No | Waitlist count uses `count()` aggregate, not a list query |
| QR-003: No raw parseInt | No | No parseInt usage |
| QR-004: JSONB typed access | No | No JSONB columns involved |
| QR-005: Rate limiting fail-closed | No | No rate limiting changes |
| QR-006: Dedup/idempotency TTL | No | No dedup logic |
| QR-007: Token validation format | No | No auth changes |
| QR-008: Public endpoint rate limiting | N/A | Changelog/waitlist routes are already public + static; cache headers reduce load naturally |
| QR-009: Fire-and-forget error logging | No | No fire-and-forget promises added |
| QR-010: Loop/wait timeouts | No | No loops or waits added |
| QR-011: DB commit before side-effects | No | No transactions |
| QR-012: No hardcoded enum strings | No | Plan types use existing `PlanType` from shared |
| QR-013: Centralized config | No | No env vars accessed |
| QR-014: No conflated states | No | Billing states already properly separated |
| QR-015: Bulk-load before loop | No | No loops |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Applicable? | Status |
|-------------|-------------|--------|
| `tinyops/no-parseint-without-validation` | No | No parseInt in changes |
| `tinyops/no-unbounded-query` | No | count() aggregate only |
| `tinyops/no-await-in-loop` | No | No loops |
| `tinyops/no-new-map-without-bounded` | No | No Map usage |
| `no-restricted-syntax` (process.env) | No | No env access |
| `no-restricted-syntax` (empty catch) | No | No catch blocks added |

All rules pass — no exceptions needed.

## Changelog

**Include entry:** No
**Reason:** Internal performance optimizations with no user-visible feature change. Cache headers and CSS refactoring are invisible infrastructure improvements.

## References

- Original issue: GitHub #503
- Activity feed implementation: `apps/web/src/hooks/use-activity-feed.ts`
- Polling interval with backoff: `apps/web/src/hooks/use-polling-interval.ts`
- Billing context: `apps/web/src/contexts/billing-status-context.tsx`
- Existing audit project: `docs/projects/frontend-perf-testing-gaps-448/`
