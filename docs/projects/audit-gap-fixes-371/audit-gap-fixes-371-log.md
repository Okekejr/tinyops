# Audit Gap Fixes (#371) Implementation Log

## Session: 2026-05-11

### Starting State
- Branch: `fix/issue-367`
- All 23 items planned across 6 phases
- Plan reviewed and approved through 4 review passes + audit verification

### Work Completed

**Phase 1: Security Fixes (P0)**
- Modified: `apps/api/src/modules/export/export.processor.ts` — removed `config` from integrations SELECT
- Modified: `apps/api/src/modules/webhooks/webhook.controller.ts` — added rate limiter injection + IP-based check before DB query
- Modified: `apps/api/src/modules/billing/billing.module.ts` — added WebhookModule import
- Modified: `apps/api/src/modules/billing/billing.controller.ts` — added rate limiter, @Ip() decorator, rate check before HMAC
- Modified: `apps/api/src/modules/system/system-health.controller.ts` — restricted health endpoint to owner/admin

**Phase 2: Reliability Fixes (P1)**
- Modified: `apps/api/src/modules/scheduler/scheduler.service.ts` — added try/catch with logging, error-level log on missing queue
- Modified: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts` — wrapped handleComplained in db.transaction()
- Modified: `apps/api/src/modules/webhooks/webhook.service.ts` — made delivery recording fault-tolerant (try/catch)

**Phase 3: Correctness Fixes (P2)**
- Modified: `apps/api/src/modules/engine/executor.service.ts` — fixed 'rule' → 'rule_alerts' category, added createdBy to StoredRule
- Modified: `apps/api/src/modules/notifications/notifications.service.ts` — improved digest count regex with fallback
- Modified: `apps/api/src/modules/deletion/deletion-purge.processor.ts` — separated email failure from purge status
- Modified: `apps/api/src/modules/system/system-health.service.ts` — implemented recentEvents with EventEmitter2 listeners
- Modified: `apps/api/src/modules/policies/enforcement.service.ts` — wired EnforcementGapTracker (recordSuccess/recordFailure)
- Verified: `apps/api/src/modules/integrations/integrations.service.ts` forceCheckHealth — already correct

**Phase 4: Observability Fixes (P3)**
- Modified: `apps/api/src/modules/auth/guards/jwt.guard.ts` — added void + .catch(logger.error) to all 3 audit writes, added appConfig import
- Modified: `apps/api/src/modules/schedules/freeze-window.service.ts` — added .catch(logger.error) to audit write

**Phase 5: Configuration Centralization (P4)**
- Modified: `apps/api/src/common/app-config.ts` — added Stripe and NEXTAUTH_SECRET getters
- Modified: `apps/api/src/modules/billing/billing.service.ts` — replaced process.env.STRIPE_* with appConfig.*
- Modified: `apps/api/src/modules/billing/stripe-webhook.service.ts` — replaced process.env.STRIPE_WEBHOOK_SECRET with appConfig
- Modified: `apps/api/src/modules/auth/guards/jwt.guard.ts` — replaced process.env.NEXTAUTH_SECRET with appConfig

**Phase 6: Hygiene Fixes (P5)**
- Modified: `apps/api/src/modules/integrations/providers/slack.provider.ts` — migrated to files.getUploadURLExternal (3-step flow with AbortController timeout)
- Modified: `apps/api/src/modules/rules/rules.controller.ts` — replaced parseInt with Zod validate()
- Modified: `apps/api/src/modules/notifications/notifications.service.ts` — added NaN check + clamping for quiet hours
- Verified: business-hours.service.ts already uses onConflictDoUpdate — no change needed

**Test Fixes**
- Modified: `apps/api/src/modules/auth/guards/jwt.guard.test.ts` — mockAuditWriter.write returns Promise
- Modified: `apps/api/src/modules/integrations/providers/slack.provider.test.ts` — updated upload test for 3-step flow
- Modified: `apps/api/src/modules/billing/billing.controller.test.ts` — added rateLimiter mock + ip param
- Modified: `apps/api/src/modules/deletion/deletion-purge.processor.test.ts` — updated assertion (email fail no longer = purge error)
- Modified: `apps/api/src/modules/policies/enforcement.service.test.ts` — added gapTracker mock to constructor
- Modified: `apps/api/src/modules/resend-webhook/resend-webhook.service.test.ts` — added transaction to DB mock

### Verification Results
- TypeScript: ✅ (only pre-existing errors in condition.service.ts/policies.service.ts remain)
- Lint: ✅ Clean
- Tests: ✅ 81/81 files pass, 1649/1649 tests pass

### Commits
- (none — awaiting user instruction)

### Decisions Made
- Phase 3.2: No metadata column exists on notifications table. Used improved regex with fallback instead of metadata approach
- Phase 3.6: forceCheckHealth already implements correct pattern — verified, no change needed
- Phase 6.4: business-hours.service.ts already uses onConflictDoUpdate — verified, no change needed

### Issues Encountered
- `actualRule.createdBy` not in StoredRule interface → added field
- Slack `params.content` typed as `unknown` → used `String(params.content ?? '')`
- `notifications.metadata` column doesn't exist → kept regex approach with NaN safety
- HealthEvent type requires `service` and `title` fields → adapted in-memory events to match interface

### Next Steps
- All implementation complete. Ready for commit when user instructs.
