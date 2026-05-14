# Fire-and-Forget Error Handling (Issue #410) Implementation Log

## Session: 2026-05-12

### Work Started
- Beginning implementation from Phase 1 (all phases unchecked)
- Plan has 7 phases: 3 backend + 4 frontend

### Work Completed
- Phase 1: PR Health progress flush fix — added progressStaleFlag closure + .catch() handlers in pr-health.service.ts, added progressStale to shared types
- Phase 2: Integration health transition correctness — restructured to insert-then-update pattern, await notify(), added context to outer .catch()
- Phase 3: Notification delivery observability — added EventEmitter2 injection, delivery log failure counter, degradation throttle, system.degraded/recovered events, updated processor-health endpoint shape
- Phase 4: Tiered progress stall escalation — 10s/20s/45s thresholds in use-pr-scan-polling.ts, visual tiered progress bar in scan-reveal.tsx, browser sleep recovery, checkOnce method
- Phase 5: Background task retry + scan recovery — retry button with max 3 retries, ghost scan recovery prompt (with pre-check), stale data banner (>24h) on PR Health page
- Phase 6: Notification delivery failure surfacing — amber pill in NotificationCenter, recent failures list in delivery-confidence.tsx, disclaimer tooltip, updated ProcessorHealthResponse type
- Phase 7: System health visualization — scan pulse ring on HealthScoreGauge, audit-gap-marker.tsx (new), notification-health-widget.tsx (new), exported Incident interface from uptime-bar.tsx, added getDeliveryHealthHistory to api-client

### Files Created
- `apps/web/src/components/notifications/audit-gap-marker.tsx`
- `apps/web/src/components/notifications/notification-health-widget.tsx`

### Files Modified
- `packages/shared/src/types/pr-health.ts` — added progressStale to SwitchProgress and PrScanProgress
- `apps/api/src/modules/pr-health/pr-health.service.ts` — progressStaleFlag closure + .catch()
- `apps/api/src/modules/integrations/integrations.service.ts` — QR-011 fix (insert-then-update)
- `apps/api/src/modules/notifications/notification-trigger.processor.ts` — EventEmitter2, delivery log metrics, throttled degradation events
- `apps/api/src/modules/notifications/processor-heartbeat.service.ts` — delivery log failure counters
- `apps/api/src/modules/notifications/system-alert.listener.ts` — TITLE_MAP/RECOVERY entries
- `apps/api/src/modules/notifications/notifications.controller.ts` — updated processor-health + new delivery-health-history endpoint
- `apps/web/src/hooks/use-pr-scan-polling.ts` — tiered stall levels, browser sleep recovery, checkOnce/dismissInterrupted/reconnect
- `apps/web/src/hooks/use-notifications.ts` — deliveryHealth polling
- `apps/web/src/components/pr-health/scan-reveal.tsx` — tiered progress bar, stall messages, retry, ghost scan recovery
- `apps/web/src/components/pr-health/health-score-gauge.tsx` — scan pulse ring + scanFailed badge
- `apps/web/src/components/dashboard/background-task-tray.tsx` — retry action with max retries
- `apps/web/src/components/notifications/notification-center.tsx` — amber delivery issues pill
- `apps/web/src/components/notifications/delivery-confidence.tsx` — recent failures, disclaimer tooltip
- `apps/web/src/components/integrations/uptime-bar.tsx` — exported Incident interface
- `apps/web/src/lib/api-client.ts` — updated getProcessorHealth type, added getDeliveryHealthHistory
- `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — scanInProgress prop on gauge, stale data banner

### Commits
- (none yet — user will instruct when to commit)

### Decisions Made
- Moved recoveryChecked/checking useState + useEffect above conditional returns to fix hooks-order lint error
- Used existing scanInProgress state in PR Health page to wire scan pulse (no polling hook needed there)
- getProcessorHealth api-client type updated to { processors, deliveryLogFailures } to match backend Phase 3 change
- Null-checked sendRate in use-notifications.ts delivery health polling (was nullable per API type)

### Issues Encountered
- React hooks called conditionally in scan-reveal.tsx (useState/useEffect after error return) — fixed by hoisting to top of component
- stats.sendRate is `number | null` per API type — added null check before comparison

### Next Steps
- Generate changelog entry
- User instructs on commit/push
