# Issue #215: Audit Hardening Implementation Log

## Session: 2026-05-02

### Work Completed

**Phase 1: Centralize FRONTEND_URL Config**
- Created: `apps/api/src/common/app-config.ts` — getter-based config utility (lazy validation for test compatibility)
- Modified 15 source files to use `appConfig.frontendUrl` / `appConfig.apiUrl`
- Deleted dead code: `apps/api/src/workers/payment-failure-email.worker.ts`
- Updated `apps/api/.env.example` with required comment
- Added 2 files the original plan missed: `policy-webhook-settings.controller.ts`, `policy-webhook.service.ts`
- Verification: `grep -r "process.env.FRONTEND_URL" apps/api/src/ --include="*.ts" | grep -v test | grep -v app-config` returns 0 results

**Phase 2: ENCRYPTION_KEY Startup Validation**
- Modified: `apps/api/src/modules/integrations/credential-encryption.ts` — added `validateEncryptionKey()` export
- Modified: `apps/api/src/modules/integrations/integrations.module.ts` — added `OnModuleInit` with validation
- Modified: `apps/api/src/worker-main.ts` — added validation for standalone worker process

**Phase 3: Security Hardening**
- Modified: `apps/api/src/modules/auth/guards/role-freshness.guard.ts` — 5-min TTL cache, `ORG_MEMBERSHIP_REVOKED` code
- Modified: `packages/shared/src/constants/error-codes.ts` — added `ORG_MEMBERSHIP_REVOKED`
- Modified: `packages/shared/src/constants/error-actions.ts` — added `force_logout` action type + mapping
- Modified: `apps/web/src/lib/format-error.ts` — added revocation message
- Modified: `apps/web/src/lib/error-toast.ts` — code-first check, Sign out action

**Phase 4: Notification Reliability**
- Modified: `apps/api/src/modules/notifications/notifications.service.ts` — `NotifyResult` return type, tracking counters
- Modified: `apps/api/src/modules/notifications/notification-trigger.processor.ts` — `'success'` severity, distinct suppression key
- Modified: `apps/api/src/modules/notifications/system-alert.listener.ts` — recovery handler implemented

**Phase 5: Destructive Action UX**
- Modified: `apps/web/src/app/(dashboard)/team/page.tsx` — ConfirmationModal for remove/transfer
- Modified: `apps/web/src/components/settings/team-tab.tsx` — ConfirmationModal for role change/remove/transfer
- Modified: `apps/web/src/components/settings/api-key-manager.tsx` — ConfirmationModal for rotate/revoke
- Modified: `apps/web/src/app/(dashboard)/policies/[id]/page.tsx` — ConfirmationModal for stale overwrite
- Modified: `apps/web/src/app/(dashboard)/policies/page.tsx` — "Recreate from config" label, no "Restored:" prefix, ApiError handling

**Phase 6: Integration UX Polish**
- Modified: `apps/web/src/lib/integration-providers.ts` — GitHub helpUrl/helpText
- Modified: `apps/web/src/components/integrations/connection-wizard.tsx` — real verify API call
- Modified: `apps/web/src/lib/api-client.ts` — verifyIntegration + getIntegrationDependencies methods
- Modified: `apps/api/src/modules/integrations/integrations.controller.ts` — verify + dependencies endpoints
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` — verifyConnection + getDependencyCount methods
- Modified: `apps/web/src/app/(dashboard)/integrations/page.tsx` — dynamic dependency counts

### Test Fixes
- Added `vi.stubEnv('FRONTEND_URL', ...)` to 5 test files that transitively import app-config
- Updated notify mock return values from `undefined` to `NotifyResult` in 2 test files

### Decisions Made
- Used getter-based lazy validation in app-config.ts instead of module-level throw — prevents test import failures while still validating at first access in production
- Reused `redirect_login`-style pattern for `force_logout` instead of creating entirely new error handling infrastructure

### Verification
- All 44 test files pass (680/680 tests)
- Zero `process.env.FRONTEND_URL` in source files (excluding tests/app-config)
- Zero `window.confirm()` in frontend source files
- Zero `Restore copy` in frontend source files
- TypeScript compiles with zero new errors (pre-existing errors in pr-health.service.ts etc. remain)
- Shared package builds cleanly

### Commits
- None yet — awaiting explicit user instruction

### Next Steps
- User review of changes
- Commit when instructed
