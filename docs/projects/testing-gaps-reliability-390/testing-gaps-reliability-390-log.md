# Testing Gaps & Reliability Communication Implementation Log

## Session: 2026-05-11 / 2026-05-12

### Starting Point
- Plan fully reviewed and audited (3 review loops, all findings zero)
- Branch: `feature/issue-390`

### Work Completed

#### Phase 1: Concurrent Health Check Deduplication
- Added `inFlightChecks` Map to `integrations.service.ts`
- Refactored `checkHealth()` into dedup layer + `executeHealthCheck()` private method
- 5 new tests: dedup same key, no-dedup different keys, map cleanup on resolve, map cleanup on failure, single notification on concurrent calls
- Fixed fake-timer issue: must keep fake timers active during cache-stale assertions

#### Phase 2: Billing Failure Paths
- Extracted `tryRestoreRules()` private helper in `billing.service.ts`
- Replaced 3 duplicated `.catch()` blocks (lines 326, 371, 612) with `tryRestoreRules(orgId, context)`
- Added 4 failure path tests + 5 `retryRuleRestoration` tests
- All 49 billing tests pass, zero regressions

#### Phase 3: Notification & Scheduler Coverage
- Created `invitation-reminder.processor.test.ts` (9 tests)
- Created `pr-health-digest.scheduler.test.ts` (7 tests)
- Created `pr-health-recovery.scheduler.test.ts` (6 tests)
- Added 2 notification failure resilience tests to integrations.service.test.ts
- Added 2 `getDegradedOrgs` tests to pr-health.service.test.ts

#### Phase 4: Notification Deduplication & Heartbeat
- Added idempotency layer to `notifications.service.ts` (Redis SET NX)
- Created `processor-configs.ts` with per-processor stale thresholds
- Created `processor-heartbeat.service.ts` (beat + getHealth)
- Wired heartbeat into all 6 processors
- Added `GET /notifications/processor-health` endpoint
- Added flap detection with GETDEL to `integrations.service.ts`
- Registered `ProcessorHeartbeatService` in module providers + exports
- Created `processor-heartbeat.service.test.ts` (8 tests)
- Added 4 idempotency dedup tests to notifications.service.test.ts
- Fixed all processor test constructors to include heartbeat mock
- Final: 2041 tests pass, 103 files, zero regressions

#### Phase 5: UX — Proactive Communication (P0)
- Created `use-system-event-toasts.ts` (3-second debounce, stable toast IDs)
- Created `system-event-toasts.tsx` wrapper component
- Created `system-event.listener.ts` (3 methods: onBillingRestorationFailed, onRecoveryStalled, onProcessorDegraded)
- Created `system-event.listener.test.ts` (5 tests)
- Wired `SystemEventListener` into billing service `tryRestoreRules` catch block
- Added `<SystemEventToasts />` to dashboard layout
- Total: 2048 tests, 104 files

#### Phase 6: Billing Recovery Timeline & Rule State Diff
- Extended `getBillingStatus()` with `recoveryTimeline` field in billing.service.ts
- Added `recoveryTimeline` type to api-client.ts `getBillingStatus` return type
- Created `recovery-timeline.tsx` — responsive horizontal/vertical timeline component
- Created `rule-state-diff.tsx` — expandable before/after rule states
- Mounted `RecoveryTimeline` in billing-tab.tsx above RuleRestorationCard
- Created `billing-recovery-complete.tsx` email template (success + partial-failure variants)
- Wired recovery email into successful restoration path (with suppressionKey, 6hr window)
- Wired partial-failure email into tryRestoreRules catch block
- All 49 billing tests pass

#### Phase 7: Notification Delivery Confidence
- Added `getDeliveryStats()` to notifications.service.ts (7-day send rate calculation)
- Added `GET /notifications/delivery-stats` endpoint
- Added `GET /notifications/audit-trail` endpoint
- Created `delivery-confidence.tsx` component (send rate card with expandable processor health)
- Created `notification-audit-trail.tsx` component (expandable recent activity log)
- Mounted both in notifications-tab.tsx
- Added apiClient methods: getDeliveryStats, getProcessorHealth, getNotificationAuditTrail
- All 40 notification service tests pass

#### Phase 8: Integration Health Timeline
- Added `GET /:provider/health-timeline` endpoint to integrations controller
- Builds 4-hour segments (180 for 30 days), forward-fills state between transitions
- Created `uptime-bar.tsx` component (canvas-based bar with hover tooltips)
- Added apiClient method stub

#### Phase 9: PR-Health Recovery & Unified Health Page
- Added `SystemEventListener` to PrHealthRecoveryProcessor (escalation on max_attempts_reached)
- Added `retryRecovery()` method to pr-health.service.ts
- Added `POST /api/pr-health/retry-recovery` endpoint
- Created `degraded-timeline.tsx` component (stalled/recovering states, retry button with cooldown)
- Added "recovering" state to OpsPulse (detects critical/attention→healthy transition)
- Added "Full health →" link to OpsPulse popover
- Created unified `/health` page (status banner, 6-card bento grid, processor health section)
- Added `GET /api/system/health/combined` endpoint
- Added NotificationsModule + ProcessorHeartbeatService to SystemModule
- Updated PrHealthRecoveryProcessor test with systemEventListener mock
- All 2048 tests pass, zero type errors in new code

### Decisions Made
- Fake timers must stay active during Promise.all when testing cache staleness (Date.now resets on vi.useRealTimers())
- Used `mockResolvedValue` instead of setTimeout mock for concurrent dedup notification test (avoids fake timer conflicts)
- `logBillingEvent` doesn't consume query indices in billing tests (billingEvents not in mock → try/catch swallows)
- Used `redis.call('GETDEL', key)` for flap detection (atomic read+delete)
- Button variant "outline" doesn't exist in this design system — used "secondary" instead
- Health page `getCombinedHealth` composes systemHealthService + heartbeatService (no separate aggregator service — the plan's suggested HealthAggregatorService was unnecessary indirection when the controller can compose directly)
- OpsPulse recovering state: static amber dot (no alternating animation — WCAG 2.3.3 concern for persistent sidebar elements)

### Next Steps
- All 9 phases complete
- Ready for manual testing and PR
