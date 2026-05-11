# Policy Fail-Closed (#362) Implementation Log

## Session: 2026-05-11

### Starting Point
- Plan audited and approved with zero findings
- Branch: feature/issue-362
- All 5 phases implemented in one session

### Work Completed

#### Phase 1: Schema & Core Fix
- Modified: `packages/shared/src/types/policy.ts` — Added `DataUnavailableBehavior` type, `dataUnavailableBehavior?` to `PolicyConditionGroup`, and `skipped?`, `retryAttempts?`, `dataNotConfigured?` to `ConditionEvalResult`
- Modified: `packages/shared/src/validation/policy-schema.ts` — Added `dataUnavailableBehaviorEnum` and `.optional()` to `policyConditionGroupSchema`
- Modified: `apps/api/src/modules/engine/condition.service.ts` — Replaced `evaluateGroup()` with behavior-aware logic (fail_closed/skip/fail_open), data-not-configured handling, all-skipped edge case, optional `fetchMetadata` parameter
- Modified: `apps/api/src/modules/policies/policies.service.ts` — Default `dataUnavailableBehavior: 'fail_closed'` on policy creation
- Modified: `apps/api/src/modules/engine/condition.service.test.ts` — Added 14 new evaluateGroup tests

#### Phase 2: Retry Logic & Notifications
- Modified: `apps/api/src/modules/policies/enforcement.service.ts` — Added retry loop (3 attempts with 0/1s/2s delays + 3s timeout), moved `EVALUATION_TIMEOUT_MS` deadline to after fetch phase, pass `fetchMetadata` to evaluateGroup, emit `data_unavailable_warning` notification with provider-level dedup, improved `formatDescription` for data-unavailable blocks
- Modified: `apps/api/src/modules/notifications/constants.ts` — Added `data_availability` category
- Modified: `apps/api/src/modules/notifications/recipient-resolver.ts` — Added `data_availability` fall-through case
- Modified: `apps/api/src/modules/notifications/notification-trigger.processor.ts` — Added `DataUnavailableWarningTrigger` + handler
- Modified: `apps/api/src/modules/notifications/notifications.service.test.ts` — Updated preference count 13→14

#### Phase 3: Frontend Configuration UI
- Modified: `apps/web/src/components/policy-builder/clause-builder.tsx` — Behavior radio group with keyboard navigation, tooltip, advisory conflict warning, progressive disclosure, framer-motion
- Modified: `apps/web/src/app/(dashboard)/policies/new/page.tsx` — `dataUnavailableBehavior` state + payload + template handling
- Modified: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — Edit state for behavior, initialized from policy data, included in save payload

#### Phase 4: Runtime UX & Override Enhancement
- Modified: `apps/api/src/modules/policies/policies.controller.ts` — Added `POST :id/evaluations/:evalId/retry` with PR-scoped rate limiting, `GET unhardened-count`, `POST bulk/harden`
- Modified: `apps/api/src/modules/policies/policies.service.ts` — Added `findEvaluation()`, `getUnhardenedCount()`, `hardenAllPolicies()` with defensive JSONB filtering

#### Phase 5: Migration & Bulk Actions
- Modified: `apps/web/src/app/(dashboard)/policies/page.tsx` — Migration banner showing unhardened count, "Harden all" button with ConfirmationModal
- Modified: `apps/web/src/lib/api-client.ts` — Added `retryPolicyEvaluation`, `getUnhardenedPolicyCount`, `hardenAllPolicies`

### Decisions Made
- Removed duplicate `FETCH_TIMEOUT_MS` constant (already existed at line 19 for dry-run)
- Used `as unknown as Record<string, unknown>` then `as PolicyConditionGroup` pattern for JSONB defensive filtering
- Rate limit key scoped to PR/SHA (`eval-retry:${orgId}:${repo}:${prNumber}:${sha}`) since endpoint re-evaluates all policies

### Issues Encountered
- Duplicate `FETCH_TIMEOUT_MS` → reused existing constant
- TypeScript cast issue with PolicyConditionGroup → needed double cast through `unknown`
- Notification preferences test expected hardcoded count → updated 13→14

### Test Results
- **1649 tests pass** across 81 test files
- Both projects (API + web) compile cleanly
- New condition service tests cover all 18 behavior×logic×data-state combinations
- Enforcement service backward compatibility test passes (fail-open behavior preserved)

### Commits
- (none yet — waiting for user instruction)

### Next Steps
- ~~Violation page retry button UI (Phase 4 Section 4b from plan — frontend-only enhancement)~~ DONE
- Verify with dev server that the radio group renders correctly
- Commit and push when user instructs

## Session: 2026-05-11 (continued)

### Work Completed

#### Phase 4b: Violation Page Retry Button & Data-Unavailability UX
- Modified: `apps/web/src/app/violations/[id]/page.tsx`
  - Added `useRef`, `useRouter` imports; added `RotateCcw`, `Clock` icons
  - Extended `ViolationData.conditionResults` interface with `skipped?`, `retryAttempts?`, `dataNotConfigured?`
  - Added retry state: `retrying`, `retryResult`, `cooldownSeconds`, `cooldownRef`
  - Added `handleRetryEvaluation()` with loading/success/still_blocked/error states + 30s cooldown timer
  - Replaced stale "auto-passed" banner with context-aware data-unavailability card (distinguishes provider outage from not-configured)
  - Shows retry attempt count from evaluation metadata
  - Retry button with full state machine: idle → retrying → success/still_blocked/error → cooldown countdown
  - Auto-refreshes page on successful recovery via `router.refresh()`
  - Updated condition result rows to show `skipped`, `dataNotConfigured` states with distinct styling
  - Added "Change data-unavailable behavior" link in help section
  - Added explanatory text for fail-closed blocked evaluations

### Decisions Made
- 30-second cooldown after each retry attempt (client-side, server also enforces rate limit)
- `router.refresh()` with 1500ms delay after success so user sees the success state before page reloads
- Distinguishes "provider down" (retryable) from "data not configured" (not retryable, needs admin setup)
- Skipped conditions get distinct muted styling (dashed border, tertiary bg) vs data-unavailable (warning tint)

### Next Steps
- Verify with dev server that the UI renders correctly
- Commit and push when user instructs
