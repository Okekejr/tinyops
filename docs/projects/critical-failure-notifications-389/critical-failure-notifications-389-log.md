# Critical Failure Notifications Implementation Log

## Session: 2026-05-11

### Starting Point
- Plan audited and approved with 2 LOW findings (both addressed in plan)
- Branch: feature/issue-389
- No prior implementation work

### Work Completed — Backend (All 6 Phases)

**Phase 1: Dunning Queue Fallback**
- Modified: `apps/api/src/modules/billing/billing.service.ts` — upgraded catch from WARN to ERROR (line 569), added payment resolution notification in handlePaymentSucceeded, added reconciliationJobs size cap
- Created: `apps/api/src/modules/billing/dunning-verification.cron.ts` — every 6h verification sweep
- Modified: `apps/api/src/modules/billing/billing.module.ts` — registered DunningVerificationCron

**Phase 2: Remove Hardcoded $19**
- Modified: `packages/shared/src/constants/limits.ts` — added `getPlanPrice()` utility
- Modified: `apps/api/src/modules/billing/billing.service.ts` — replaced `?? 19` with `getPlanPrice()`
- Modified: `apps/api/src/modules/notifications/payment-failure.processor.ts` — used fallback mode

**Phase 3: fetchData Timeout**
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` — added 30s Promise.race timeout to fetchData, timing logs to executeAction, getHealthOverview method, fixed empty recipients
- Modified: `apps/api/src/modules/pr-health/pr-health.module.ts` — registered notification-triggers queue
- Modified: `apps/api/src/modules/pr-health/pr-health.service.ts` — injected queue, added partial scan notification trigger
- Modified: `apps/api/src/modules/notifications/notification-trigger.processor.ts` — added PartialScanTrigger interface, handlePartialScan handler, updated timeout notification copy

**Phase 4: Execution Timeout Fallback**
- Modified: `apps/api/src/worker-main.ts` — added notifications+orgMembers imports, upgraded rule-recovered to ERROR, replaced timeout .catch(warn) with ERROR + direct DB batch insert fallback

**Phase 5: Cap reconciliationJobs + Fix Recipients**
- Modified: `apps/api/src/modules/billing/billing.service.ts` — added MAX_RECONCILIATION_JOBS=50 cap
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` — replaced `recipients: []` with recipientResolver

**Phase 6: Integration Metrics & Observability Backend**
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` — added structured timing logs, getHealthOverview
- Created: `apps/api/src/modules/integrations/integration-health-sweep.cron.ts` — every 30min health sweep
- Modified: `apps/api/src/modules/integrations/integrations.module.ts` — registered IntegrationHealthSweepCron
- Modified: `apps/api/src/modules/integrations/integrations.controller.ts` — added GET health/overview endpoint
- Rebuilt shared package

### Type Check Result
- Zero new type errors introduced (14 pre-existing errors from tracked issues)
- Shared package builds cleanly
- All new files compile

### Decisions Made
- Kept pre-existing `integrationHealthTransitions` import errors (tracked in other issues)
- Used batch `db.insert().values([...])` for fallback notifications (per audit finding)
- Placed `health/overview` route before parameterized `:provider/health` to avoid route conflicts

### Work Completed — Frontend (Session 2, continued)

**Phase 1e: Persistent Past-Due Banner** (done in previous session)
- Modified: `apps/web/src/components/billing/payment-failure-banner.tsx` — GracePeriodTimeline, non-dismissible logic

**Phase 1f: Dunning Final Warning Modal**
- Created: `apps/web/src/components/billing/dunning-final-warning-modal.tsx`
- SVG countdown ring with framer-motion, focus trap, 24h TTL localStorage dismiss
- Clears dismiss on paymentStatus=active, shows at Day 12+, full accessibility

**Phase 1g: Payment Recovery Slide-Over**
- Created: `apps/web/src/components/billing/payment-recovery-panel.tsx`
- Uses existing Sheet component, billing portal redirect, timeline, retry flow
- Responds to `?action=update-payment` URL param

**Phase 3f: Re-scan Mechanism**
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx`
- Handles `?action=rescan&repo=X` URL param, triggers handleRefresh, shows toast

**Phase 4c: Bell Escalation Animation**
- Modified: `apps/web/src/components/notifications/notification-center.tsx`
- Danger: faster 600ms shake (4 oscillations), badge-urgency glow (3 cycles, stops)
- First-time danger tooltip, localStorage gate
- Modified: `apps/web/tailwind.config.ts` — added badge-urgency keyframe + animation

**Phase 4d: Active Failures Card**
- Created: `apps/web/src/components/notifications/active-failures-card.tsx`
- Renders for unread danger-level rule_alerts, classifies by type (timeouts/rate-limited/connection)
- Animated counts, mute dropdown, re-run confirmation flow
- StatusPulse critical, border-danger/20 bg-danger/[0.03] visual treatment

**Phase 6f-6k: Observability Dashboard** (done in previous session)
- Created: observability-dashboard.tsx, uptime-bar.tsx, incident-timeline.tsx
- Created: integration-health-widget.tsx, wired to dashboard + integrations page

**Phase 6l: Feature Discovery**
- Modified: `apps/web/src/components/notifications/notification-center.tsx`
- "What's new" badge with version key, navigates to /integrations?tab=health

### Type Check Result (Session 2)
- Zero errors for `@tinyops/web`
- All new components compile cleanly

### Decisions Made (Session 2)
- Used billing portal redirect (not inline Stripe Elements) since that's the existing pattern
- Re-run action navigates to rules page (no dedicated re-run API exists yet)
- Mute is client-side only (localStorage) — backend mute is out of scope
- Feature discovery version key prevents repeat showing across tabs/sessions

### Next Steps
- Tests (all phases) — unit + integration tests per plan
- Optionally wire DunningFinalWarningModal and PaymentRecoveryPanel into layout
