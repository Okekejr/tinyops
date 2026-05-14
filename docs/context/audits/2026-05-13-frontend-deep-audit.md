## AI Context Summary

**Purpose**: Deep frontend codebase audit findings and GitHub issue sync
**Use When**: Reviewing frontend health, planning sprints, tracking technical debt
**Audit Depth**: deep
**Audit Date**: 2026-05-13

---

# Frontend Deep Audit Report

**Date**: 2026-05-13
**Auditor**: Claude (audit-codebase skill)
**Depth**: deep
**Scope**: Frontend only — all pages, components, hooks, and utilities in apps/web/src/
**Git Commit**: a9c6a827
**Branch**: fix/issue-444

## Executive Summary

- **Total findings**: 38
- **Critical**: 0 | **Bug**: 12 | **Gap**: 18 | **Inconsistency**: 7 | **Cleanup**: 1
- **New issues created**: 7
- **Existing issues updated**: 0
- **Overall health**: NEEDS ATTENTION

Primary risk areas: async race conditions across rules/policies/PR-health (10 findings), silent error swallowing in dashboard/settings (9 findings), and UX feedback gaps on mutations (8 findings). The PR Health page at 876 lines is a maintainability risk that amplifies other issues.

## Findings by Dimension

### 1. Broken & Incomplete Implementations

- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:543-554` — `handleRetryScheduler` doesn't reset loading state on success path; spinner stays stuck
- `apps/web/src/components/marketing/before-after.tsx:17` — `# TODO: someone please fix this` is intentional (design mockup) but confuses contributors (CLEANUP)

### 2. Dead Code & Unused Exports

None found — codebase is clean of dead frontend exports.

### 3. Frontend ↔ Backend Wiring Gaps

- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx:207-227` — `Promise.all` for multiple endpoints; one failure (e.g., snoozedFindings) kills all results instead of graceful degradation
- `apps/web/src/app/(dashboard)/dashboard/pr-health/settings/page.tsx:114-121` — Sequential threshold saves report "some saved" without identifying which failed

### 4. Schema & Type Consistency

- `apps/web/src/app/unsubscribe/[token]/page.tsx:158,174,188,197` — `undefined as any` bypasses TypeScript 4 times
- `apps/web/src/hooks/use-rules-data.tsx:44-47` — Multiple `as unknown as` casts for fields not in API response type
- `apps/web/src/app/(marketing)/pricing/page.tsx:24` — `stripeConfigured` not in BillingStatus type, accessed via Record cast
- `apps/web/src/app/(dashboard)/policies/new/page.tsx:71-73` — sessionStorage read without lazy initializer causes hydration mismatch risk

### 5. Validation & Error Handling

- `apps/web/src/app/(dashboard)/dashboard/page.tsx:200` — Rule names fetch only console.errors on failure
- `apps/web/src/components/settings/profile-tab.tsx:108,115` — Session update failure silent
- `apps/web/src/components/settings/billing-tab.tsx:76-79` — Usage check error swallowed
- `apps/web/src/app/(dashboard)/notifications/page.tsx:89` — Digest error only shown in empty state
- `apps/web/src/app/(dashboard)/schedules/page.tsx:80` — Freeze window refresh `catch { /* ignore */ }`
- `apps/web/src/app/(dashboard)/approvals/page.tsx:125` — Team member names fail silently
- `apps/web/src/components/marketing/changelog-pill.tsx:12-15` — Fetch error swallowed
- `apps/web/src/components/marketing/landing-updates.tsx:50` — Section vanishes on error
- `apps/web/src/hooks/use-upgrade.ts:14-15` — Missing `setLoading(null)` reset on priceId validation failure

### 6. Configuration & Environment

None found — env vars are properly centralized through Next.js config.

### 7. Best Practices & Code Quality

- `apps/web/src/app/(dashboard)/dashboard/page.tsx:72` + `analytics/page.tsx:37` — localStorage writes without try-catch (quota-exceeded or private browsing will throw)

### 8. Security Posture

No new security vulnerabilities found. Auth flows properly validated, tokens handled securely, callback URLs sanitized.

### 9. UX Logic & User Flows

- `apps/web/src/components/marketing/marketing-footer.tsx:17` — Blog link → 404 (no /blog page exists)
- `apps/web/src/components/marketing/marketing-footer.tsx:24` — Discord link → `#` (dead)
- `apps/web/src/app/(dashboard)/policies/page.tsx:443-450` — Toggle revert silent on failure
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx:383-410` — dryRunResults cleared on save without warning
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:410-430` — 403 on test shows generic error, not permission explanation
- `apps/web/src/app/(dashboard)/dashboard/deploy-safety/page.tsx:213-242` — No feedback for partial API degradation
- `apps/web/src/components/deploy-safety/rollback-button.tsx:58-80` — No progress after rollback trigger
- `apps/web/src/app/account/confirm-deletion/content.tsx:106,123,155,158,175,189` — window.location.href breaks SPA navigation (6 instances)

### 10. Async Flow & Runtime Behavior

- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx:281` — `checkStaleness` callback not cancellable on unmount
- `apps/web/src/app/(dashboard)/policies/[id]/page.tsx:428-437` — `handleDryRun` missing cancellation token
- `apps/web/src/hooks/use-rules-data.tsx:34-55` — No abort mechanism; error state permanent
- `apps/web/src/app/(dashboard)/rules/page.tsx:334-363` — AbortRef leak + stale cache on rule list change
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx:264-270` — Debounce timer not cleared on unmount
- `apps/web/src/app/(dashboard)/approvals/page.tsx:195-201` — Selection pruned during batch operations
- `apps/web/src/app/(dashboard)/logs/page.tsx:209-210` — Polling resume stale closure risk
- `apps/web/src/hooks/use-api-call.ts:189` — setTimeout not stored for cleanup
- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx:243` — Scan start failure not handled before poll loop
- `apps/web/src/app/violations/[id]/page.tsx:123` — Disabled exhaustive-deps with potentially unstable dependency

### 11. Performance & Scalability

- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — 876-line monolith with 22+ hooks; impossible to code-split or lazy-load individual features

### 12. Testing Gaps

- Standalone pages (invite, transfer-undo, account deletion, violations) lack tests for critical flows: expired tokens, rate limiting, multi-step confirmation
- `apps/web/src/hooks/use-rules-data.tsx` — Context provider with complex caching logic has no unit tests

### 13. Cross-Module Consistency

- Error logging: integration-health-widget logs AND sets state; other widgets only set state
- Supplementary data: team page uses `catch(() => void 0)` while other pages show degraded banners
- Polling: notifications hook uses raw setInterval while other pages use usePoll hook
- localStorage: some files wrap in try-catch, others don't
- Settings save: Deploy Safety uses atomic echo verification; PR Health uses sequential loop
- Fire-and-forget: `error-toast.ts:60` uses empty `.catch(() => {})` violating QR-009
- JSON parse errors: silently caught as `{}` in multiple files without logging

## GitHub Issue Sync

### New Issues Created
| # | Title | Severity | Dimension |
|---|-------|----------|-----------|
| #461 | Frontend async race conditions: unmount cleanup, stale callbacks, polling races | BUG | 10 |
| #462 | Silent error swallowing and missing user feedback in dashboard/settings | BUG | 5 |
| #463 | Dead links and missing routes in marketing footer | BUG | 9 |
| #464 | Type safety violations and unsafe type casts in frontend | GAP | 4 |
| #465 | PR Health page exceeds 876 lines — maintainability and performance risk | GAP | 11 |
| #466 | UX gaps: missing feedback after mutations, optimistic update failures, navigation | BUG | 9 |
| #467 | Cross-module consistency: error handling, polling, and storage patterns diverge | INCONSISTENCY | 13 |

### Existing Issues Updated
None — all findings are net-new relative to existing tracked issues (#441-#448 focus on different areas).

## Reconciliation

38 findings from 6 agents → 48 checklist items across 7 issues. Delta: 0 (all findings accounted for; some issues contain multiple related items that map to a single finding).

## Top Priority Actions

1. **#461 — Async race conditions** (BUG): 10 components missing cleanup. Highest user-impact since stuck spinners and stale data are visible. Start with rules/[id] and policies/[id] which have the most state.
2. **#466 — UX feedback gaps** (BUG): 8 user flows give no feedback on failure. Policy toggle silent-revert and PR Health partial-save are the most disorienting.
3. **#462 — Silent error swallowing** (BUG): 9 components catch errors without user notification. Dashboard rule names and sidebar profile are the most visible.
4. **#465 — PR Health 876-line page** (GAP): Root cause of multiple #461 findings. Extracting into hooks makes individual behaviors testable and prevents future regressions.
5. **#463 — Dead marketing links** (BUG): Quick fix. Blog → changelog redirect, Discord → remove or add URL.

## Areas Not Covered

- Runtime behavior under real network latency (only traced code paths)
- Mobile responsiveness and touch interactions
- Accessibility (screen readers, keyboard navigation beyond basic tabbing)
- Bundle size analysis (actual webpack/turbopack output)
- E2E test coverage (only checked for unit/integration tests)
