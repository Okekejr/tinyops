# Scheduler Rule Restoration #398 Implementation Log

## Session: 2026-05-12

### Starting State
- Branch: `fix/issue-398`
- Plan fully reviewed and approved (3 loops, audit passed)
- No code changes yet — starting Phase 1

### Work Completed
- Phase 1: Backend scheduler registration/de-registration — COMPLETE
  - Added `registerRestoredRules()` to RulesService (per-rule registration with retry on failure)
  - Added `removeRuleJobs()` to RulesService (bulk de-registration, best-effort)
  - Wired `RulesModule` into `BillingModule`, injected `RulesService` into `BillingService`
  - Updated `handleSubscriptionDeleted()` with fire-and-forget `removeRuleJobs()` call
  - Rewrote `restoreDowngradedRules()` with `pending_registration` + `registerRestoredRules()` after tx
  - Rewrote `prioritizeForDowngrade()` with both registration (kept rules) and removal (disabled rules)
  - Updated `tryRestoreRules` and `retryRuleRestoration` return types to include `schedulerFailures`
  - Consolidated `reEnableDowngradeDisabledRules` to delegate to `RulesService.restoreDowngradedRules()`
  - Updated all Redis cache TTL from 300→600 with `restoredAt` timestamp
  - Modified: `apps/api/src/modules/rules/rules.service.ts`
  - Modified: `apps/api/src/modules/billing/billing.service.ts`
  - Modified: `apps/api/src/modules/billing/billing.module.ts`

### Decisions Made
- Used delegation pattern (BillingService → RulesService) to avoid circular dependency
- Fire-and-forget for scheduler de-registration in downgrade (rules won't execute anyway since `enabled=false`)

### Verification
- TypeScript compilation: PASS (0 new errors; 11 pre-existing errors unrelated to our changes)

### Issues Encountered
- (none)

### Phase 2 Completed
- Updated `system-health.controller.ts` scheduler query: added `pending` count
- Updated scheduler return logic: `degraded` when pending > 0, updated metric strings
- No type changes needed (OpsHealthIndicator.metric is already `string`)

### Phase 8 Completed
- Expanded `auditBrokenRules` in `rules.service.ts`:
  - Added `stuckPending` query: pending_registration > 5 min, limit(50)
  - Added `staleRegistered` query: registered but lastRunAt > 7 days, limit(50)
  - All three groups now attempt re-registration with error handling
  - Added `lt` import from drizzle-orm
  - Sets `schedulerLastVerifiedAt` on successful re-registration

### Phase 3 Completed
- Updated `computeHealth()` in `rule-health-indicator.tsx`:
  - Added `schedulerStatus`, `triggerType`, `expectedIntervalMs` props
  - Returns `pending` for `pending_registration`, `failing` for `registration_failed`
  - Added overdue detection (3x expected interval)
- Updated tooltips with user-friendly language (no scheduler jargon)
- Rules list page: expanded scheduler badges to all non-webhook trigger types
  - Changed "Schedule failed" → "Not running", "Registering" → "Activating"
  - Added `!rule.disabledByDowngrade` guard
  - Added `StatusPulse` import, `aria-label`, `role="status"`
- Rule detail page: passed `schedulerStatus` and `triggerType` to `RuleHealthIndicator`

### Phase 4 Completed
- Rewrote `rule-restoration-card.tsx` with per-rule failure display:
  - Shows list of failed rules with retry buttons
  - Per-rule retry via `apiClient.retryScheduler(ruleId)`
  - Retry count tracking with escalating error messages
  - Card shows when `showCard || unresolvedFailures.length > 0`
  - Edge case: already-restored rules handled gracefully
- Updated `restoreRules` response type in `api-client.ts` to include `schedulerFailures`

### Phase 5 Completed
- Rewrote `billing-status-context.tsx`:
  - Added `restorationActive` state with 10s poll during restoration
  - Auto-deactivates after 2 minutes
  - Safety guard: resets if Redis cache expires
  - Toast differentiation: total failure / partial failure / full success
  - Proof-of-life toast when first execution appears post-restore
  - Fallback reassurance toast after 2-minute window
- Backend: Added `firstExecutionSinceRestore` to `getBillingStatus`:
  - Queries first successful execution after `restoredAt` timestamp
  - Caches result in `restore-first-exec:{orgId}` with 600s TTL
  - Only queries within 10-minute window
- Updated `getBillingStatus` response type in `api-client.ts`

### Phase 6 Completed
- Added `degradedHref` to scheduler indicator in `ops-health-strip.tsx`
- Fixed `resolvedHref` logic: `degradedHref` only for degraded (not failing)
- Added `scheduler_pending`, `scheduler_failed`, and `timeout` filter support in rules page

### Phase 7 Completed
- Added `prevSchedulerStatuses` ref and `recentlyRegistered` Map state
- Tracks pending→registered transitions between polls
- Glow animation on rule rows via outline-color transition
- Staggered 80ms delay per rule for cascade effect
- `motion-reduce:!outline-none` for accessibility
- Auto-clears after 2.5s

### Verification
- API TypeScript compilation: PASS (0 new errors; 11 pre-existing unrelated)
- Web TypeScript compilation: PASS (0 new errors)

### Post-Implementation Review Fixes
- **BLOCKER fixed**: Added `schedulerStatus` and `disabledByDowngrade` to `fetchRules` mapping in rules page
- **BLOCKER fixed**: Changed rule detail page banners from `triggerType === 'schedule'` to `!== 'webhook'`
- **HIGH fixed**: Replaced developer jargon in rule detail banners ("register this rule's schedule" → "could not be activated")
- **HIGH fixed**: OpsHealthStrip metric text: "registered"/"registering" → "active"/"activating"
- **HIGH fixed**: Fallback timer in billing-status-context was resetting on every data change (removed `data?.rulesRestored` from deps)
- **HIGH fixed**: Inconsistent Redis TTL (300 → 600) in `handleSubscriptionUpdated` and `handlePaymentSucceeded`
- **LOW fixed**: `recentlyRegistered` glow timeout cleaned up on unmount (added ref + cleanup)
- **Tests fixed**: Added `mockRulesService` to both billing test files (constructor now requires `RulesService`)
- **Tests fixed**: Updated query expectations in tests that relied on old `reEnableDowngradeDisabledRules` DB logic

### Final Verification
- API TypeScript compilation: PASS (0 new errors; 11 pre-existing)
- Web TypeScript compilation: PASS (0 errors)
- API tests: 2043 pass / 5 fail (all 5 are pre-existing `getPlanPrice` issue)
- DB migrations: NONE NEEDED (all columns already exist in schema)
- Local app start: BLOCKED by pre-existing `getPlanPrice` import issue (same on clean branch)

### Next Steps
- NOT committed or pushed (per user instruction)
- QA testing requires fixing the pre-existing `getPlanPrice` shared package export first
