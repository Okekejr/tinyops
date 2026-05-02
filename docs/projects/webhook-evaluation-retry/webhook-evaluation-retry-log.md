# Webhook Evaluation Retry Implementation Log

## Session: 2026-05-02

### Phase 1: Database Schema & Shared Types - COMPLETE
- Extended webhook deliveries schema (8 columns + index), organizations schema (policyAlertConfig)
- Extended shared types: PolicyWebhookDelivery, EvaluationAttempt, EnforcementGap, DashboardSummary, HeartbeatResponse, PackCategory
- Fixed HeartbeatEvent local type in protection-heartbeat.tsx
- Added ScheduleModule.forRoot() to app.module.ts
- Fixed analytics.service.ts DashboardSummary defaults
- Generated migration: 0026_nappy_shiva.sql

### Phase 2: BullMQ Queue Service & Processor - COMPLETE
- Created policy-evaluation-queue.service.ts (queueEvaluation + queueReEvaluation with dedup jobId)
- Created policy-evaluation.processor.ts (retry logic, silent-failure detection, notification triggering)
- Updated policy-webhook.service.ts (logDelivery returns row, updateDeliveryEvalStatus, getAlertConfig, updateAlertConfig)
- Updated policy-webhook.controller.ts (replaced fire-and-forget with queued evaluation, ServiceUnavailableException)
- Updated policies.module.ts (BullMQ queues, new providers)

### Phase 3: GitHub Commit Status on Evaluation Failure - COMPLETE
- Added getMatchingPolicyCount, postEvaluationFailedStatuses, postRetryPendingStatuses to enforcement.service.ts
- Updated postFailOpenStatus description text

### Phase 4: Admin Notification Wiring - COMPLETE
- Added PolicyEvaluationFailedTrigger type and handler to notification-trigger.processor.ts
- Created policy-evaluation-failed.tsx email template
- Uses integration_issues category (not policy_violations)

### Phase 5: Re-Evaluate Open PRs Endpoint - COMPLETE
- Added POST /api/policy-webhooks/re-evaluate endpoint
- Injected PolicyEvaluationQueueService into settings controller

### Phase 6: Webhook Delivery Stats & Enforcement Gap API - COMPLETE
- Extended getDeliveryStats with eval metrics (evalSuccessRate, evalFailedCount)
- Added getEnforcementGaps method and endpoint
- Added GET /api/policy-webhooks/enforcement-gaps endpoint
- Added GET/PUT /api/policy-webhooks/alert-config endpoints
- Added frontend API client methods for all new endpoints

### Phase 7: Webhook Activity Log UI Enhancement - COMPLETE
- Added EVAL_STATUS_CONFIG, EVAL_COLOR_MAP, new REJECT_HELP entries
- Added two-phase status indicator with Tooltip and aria-label
- Added eval status Badge in delivery rows
- Added retry timeline stepper (responsive: vertical mobile, horizontal desktop)
- Added "Check Failed" filter with optgroup separation
- Added conditional "Check Health" KPI card (replaces Avg Time during incidents)
- Added ReCheckButton component with full interaction cycle

### Phase 8: Dashboard Integration - COMPLETE
- Extended ProtectionHeartbeat TYPE_COLORS with eval_failure (purple)
- Created evaluation-health-widget.tsx (conditional, full-width, with loading/null states)
- Wired widget into dashboard page after ProtectionZone cards

### Phase 9: Notification Tab Alert Configuration - COMPLETE
- Created PolicyAlertConfig component (expandable panel in notifications tab)
- Threshold, commit status toggle, escalation config with helper text
- Uses existing inline toggle pattern from QuietHoursSection

### Phase 10: Policy Detail Page Enhancements - COMPLETE
- Added Re-check button in policy detail header (next to Simulate)

### Ancillary Fixes
- Added 'policy-checks' to categoryIcons in problem-picker.tsx and empty-dashboard.tsx

### All Files Created
- apps/api/src/modules/policies/policy-evaluation-queue.service.ts
- apps/api/src/modules/policies/policy-evaluation.processor.ts
- packages/email/src/templates/policy-evaluation-failed.tsx
- apps/web/src/components/dashboard/evaluation-health-widget.tsx
- packages/db/src/migrations/0026_nappy_shiva.sql

### All Files Modified
- packages/db/src/schema/policy-webhook-deliveries.ts
- packages/db/src/schema/organizations.ts
- packages/shared/src/types/policy-webhook.ts
- packages/shared/src/types/analytics.ts
- packages/shared/src/constants/packs.ts
- apps/api/src/app.module.ts
- apps/api/src/modules/analytics/analytics.service.ts
- apps/api/src/modules/policies/policy-webhook.controller.ts
- apps/api/src/modules/policies/policy-webhook.service.ts
- apps/api/src/modules/policies/policies.module.ts
- apps/api/src/modules/policies/enforcement.service.ts
- apps/api/src/modules/policies/policy-webhook-settings.controller.ts
- apps/api/src/modules/notifications/notification-trigger.processor.ts
- apps/web/src/lib/api-client.ts
- apps/web/src/components/settings/policy-webhook-activity.tsx
- apps/web/src/components/settings/notifications-tab.tsx
- apps/web/src/components/dashboard/protection-heartbeat.tsx
- apps/web/src/app/(dashboard)/dashboard/page.tsx
- apps/web/src/app/(dashboard)/policies/[id]/page.tsx
- apps/web/src/components/onboarding/problem-picker.tsx
- apps/web/src/components/dashboard/empty-dashboard.tsx

### Verification
- @tinyops/shared build: PASS
- @tinyops/db build: PASS
- @tinyops/api build: PASS
- @tinyops/api lint: PASS
- @tinyops/email build: PASS
- @tinyops/web build: PASS
