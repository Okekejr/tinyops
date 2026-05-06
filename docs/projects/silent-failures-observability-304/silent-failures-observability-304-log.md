# Silent Failures & Observability (#304) Implementation Log

## Session: 2026-05-05

### Starting State
- Branch: `feature/issue-304` (fresh from origin/main)
- Plan reviewed and approved through 3 review loops + audit (all clean)
- No implementation started yet

### Work Completed
- Phase 2.1: Created `packages/shared/src/constants/rule-modes.ts` — RULE_MODES runtime constant
- Phase 2.2: Created `packages/shared/src/types/enforcement-health.ts` — all new health response types
- Phase 2.3: Added exports to `packages/shared/src/index.ts`
- Phase 2 VERIFIED: `pnpm --filter @tinyops/shared build` passes clean
- Phase 1.1: Fixed hardcoded URL in `system-alert.listener.ts` — `appConfig.frontendUrl` replaces `process.env.APP_URL`
- Phase 1.2: Fixed hardcoded mode strings in `billing.service.ts` — uses `RULE_MODES.DISABLED` and `RULE_MODES.LIVE`
- Phase 1.3: Fixed swallowed Redis error in `stripe-webhook.service.ts` — `log.warn()` with context
- Phase 1.4: Updated commit status descriptions in `enforcement.service.ts` — all three helpers + call sites updated with `enforcementLevel` param
- Phases 1+2 VERIFIED: No type errors in changed files (pre-existing unrelated errors in lru-cache/ua-parser-js)

### Decisions Made
- Implementing Phase 2 before Phase 1 (Phase 1.2 depends on RULE_MODES from Phase 2.1)
- Using `log.warn()` (module-level logger) in stripe-webhook fix, not `this.logger`
- Commit status stays `'success'` for fail-open — only descriptions improved

- Phase 3.1: Added `getEnforcementHealth()` to policies.service.ts — batch queries, no N+1
- Phase 3.2: Added `getBillingHealthData()` to billing.service.ts + `GET /billing/health` endpoint in controller
- Phase 3.3: Created `system-health.service.ts` (new file), updated `system.module.ts` with DI wiring, added `GET /system/health/detail` and `GET /system/critical-alerts` endpoints
- Phase 5.1: Added `EventEmitter2` to `EnforcementService` constructor
- Phase 5.4: Added `system.degraded` event emission for critical policy failures
- Phase 5.3: Added `'policy-enforcement-degraded'` to TITLE_MAP in system-alert.listener.ts
- All backend phases (1-3, 5 backend portions) VERIFIED: `tsc --noEmit` passes (no new errors)

### Files Created
- `packages/shared/src/constants/rule-modes.ts`
- `packages/shared/src/types/enforcement-health.ts`
- `apps/api/src/modules/system/system-health.service.ts`

### Files Modified
- `packages/shared/src/index.ts` — added exports
- `apps/api/src/modules/notifications/system-alert.listener.ts` — appConfig import, URL fix, new alert type
- `apps/api/src/modules/billing/billing.service.ts` — RULE_MODES import, mode string fixes, getBillingHealthData
- `apps/api/src/modules/billing/billing.controller.ts` — GET /billing/health endpoint
- `apps/api/src/modules/billing/stripe-webhook.service.ts` — log.warn in unmarkProcessed
- `apps/api/src/modules/policies/enforcement.service.ts` — commit status improvements, EventEmitter2, system.degraded
- `apps/api/src/modules/policies/policies.service.ts` — inArray import, getEnforcementHealth method
- `apps/api/src/modules/policies/policies.controller.ts` — GET /enforcement-health endpoint
- `apps/api/src/modules/system/system-health.controller.ts` — RolesGuard imports, SystemHealthService DI, 2 new endpoints
- `apps/api/src/modules/system/system.module.ts` — PoliciesModule import, SystemHealthService provider

- Phase 4.1: Added API client methods (getEnforcementHealth, getBillingHealth, getSystemHealthDetail, getCriticalAlerts)
- Phase 4.2: Created `PolicyConfidenceRibbon` component with 6px segments, warming state, help tooltip
- Phase 4.3: Created `SystemHealthPanel` slide-over (440px, keyboard escape, service list with StatusPulse)
- Phase 4.4: Created `SystemDegradationBanner` (top-of-dashboard, context-specific CTA)
- Phase 4.5: Created `CriticalAlertCard` (static red, tinted pill badge, localStorage dismiss)
- Phase 4 hook: Created `useSignalPriority` hook (signal deduplication, localStorage 4h TTL, cleanup)
- Phase 5.2+5.3: Updated system-alert email template with deep-links, fallback text, policy-enforcement-degraded support
- ALL PHASES VERIFIED: shared, email, api packages build clean. No type errors in new frontend files.

### Files Created (Phase 4+5)
- `apps/web/src/hooks/use-signal-priority.ts`
- `apps/web/src/components/policies/policy-confidence-ribbon.tsx`
- `apps/web/src/components/dashboard/system-degradation-banner.tsx`
- `apps/web/src/components/dashboard/critical-alert-card.tsx`
- `apps/web/src/components/dashboard/system-health-panel.tsx`

### Files Modified (Phase 4+5)
- `apps/web/src/lib/api-client.ts` — 4 new API methods
- `packages/email/src/templates/system-alert.tsx` — deep-links, fallback text, actionUrl prop

- Phase 4 integration: Wired `SystemDegradationBanner`, `CriticalAlertCard`, and `SystemHealthPanel` into dashboard page
- Phase 4 integration: Added `useSignalPriority` hook to dashboard with signal deduplication
- Phase 4 integration: Added enforcement health polling to policies page with confidence map
- Phase 4 integration: Added `confidence` prop to `PolicyCard` with color-coded percentage + tooltip
- ALL PHASES COMPLETE: `tsc --noEmit` passes on all packages (shared, email, api, web)

### Files Modified (Integration)
- `apps/web/src/app/(dashboard)/dashboard/page.tsx` — imports + hook + conditional rendering of alerts/banner/panel
- `apps/web/src/app/(dashboard)/policies/page.tsx` — enforcement health polling, confidence map, card prop
- `apps/web/src/components/policies/policy-card.tsx` — confidence prop, inline color-coded percentage

### Implementation Status
- 15 files modified, 8 files created
- All type-check clean across all packages
- Ready for: commit + push + PR (awaiting user instruction)

### Next Steps
- User to instruct commit/push
- Post-implementation: run test suite, manual verification per plan success criteria
