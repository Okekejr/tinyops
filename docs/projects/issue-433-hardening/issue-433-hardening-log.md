# Issue #433 Hardening Implementation Log

## Session: 2026-05-12/13

### Work Completed
- Phase 1: Billing JSON.parse crash fix + deploy-safety non-blocking audit write
- Phase 2: Log level promotions (warn→error), health check notification, export processor conditional logging
- Phase 3: JSONB validation (policy alert config, approval settings, PR health conditionConfig, action service blocklist)
- Phase 4: Unsubscribe token hardening (30-day TTL, scoped view, expired token 410, resend endpoint, legacy CAN-SPAM flow)
- Phase 5: InlineStatusBanner component, template path validation in action picker

### Files Modified
- `apps/api/src/modules/billing/billing.service.ts` — try/catch around 2 JSON.parse calls
- `apps/api/src/modules/deploy-safety/deploy-safety.service.ts` — non-blocking audit, error logging, health-check notification
- `apps/api/src/modules/deploy-safety/deploy-safety.module.ts` — added NotificationsModule import
- `apps/api/src/modules/export/export.processor.ts` — conditional error/debug R2 upload logging
- `apps/api/src/modules/policies/policy-webhook.service.ts` — JSONB validation + notification on repair
- `apps/api/src/modules/policies/policies.module.ts` — added NotificationsModule import
- `apps/api/src/modules/team/team.service.ts` — per-field approval settings validation + notification
- `apps/api/src/modules/pr-health/pr-health.service.ts` — extractConditionRepo helper
- `apps/api/src/modules/engine/action.service.ts` — BLOCKED_SEGMENTS static Set for template traversal
- `apps/api/src/modules/notifications/unsubscribe.controller.ts` — scoped view, 410 expired token, resend endpoint, Redis DI
- `apps/api/src/modules/notifications/notifications.service.ts` — appConfig TTL, category in unsubscribe URL
- `apps/api/src/common/app-config.ts` — unsubscribeTokenTtlMs getter
- `apps/web/src/app/unsubscribe/[token]/page.tsx` — scoped view, legacy flow, expired token UI
- `apps/web/src/components/ui/inline-error.tsx` — InlineStatusBanner component added
- `apps/web/src/components/rule-builder/action-picker.tsx` — template path validation

### Decisions Made
- Used `forwardRef()` for circular dependency (DeploySafety/Policies → Notifications)
- Added `RecipientResolver` injection to all 3 services that call `notify()` (DeploySafety, PolicyWebhook, Team)
- Used `'GONE'` error code instead of custom `'TOKEN_EXPIRED'` (must use existing ErrorCode enum)
- Approval settings validation is per-field (not all-or-nothing) based on Drizzle schema having no `minApprovers`
- Unsubscribe page has 3 modes: scoped (with ?c=), legacy (no param, one-click unsubscribe-all), and full preferences (fallback)

### Verification
- `tsc --noEmit` passes (0 new errors; 4 pre-existing in other files)
- `eslint` passes with 0 errors on all changed files (only pre-existing warnings)

### Session 2: 2026-05-13

### Work Completed (Session 2)
- Phase 5 stretch: `getHealthCheckStatus()` service method on DeploySafetyService
- Phase 5 stretch: Deploy-status controller endpoint now includes health check data
- Phase 5 stretch: `HealthCheckPill` component in SafeToDeployBanner with expandable detail section
- Changelog entry: `apps/web/content/updates/2026-05-13-backend-hardening.md`

### Files Modified (Session 2)
- `apps/api/src/modules/deploy-safety/deploy-safety.service.ts` — added `getHealthCheckStatus()` method
- `apps/api/src/modules/deploy-safety/deploy-safety.controller.ts` — deploy-status endpoint includes healthCheck
- `apps/web/src/components/deploy-safety/safe-to-deploy.tsx` — HealthCheckPill + expandable details with InlineStatusBanner

### Final Status
- ALL plan phases fully implemented (including Phase 5 stretch goals)
- Changelog entry created
- `tsc --noEmit` passes (0 new errors; 6 pre-existing across both packages)
- `eslint` passes with 0 errors on all changed files (only pre-existing warnings)

### Remaining
- User has not yet authorized commit/push
