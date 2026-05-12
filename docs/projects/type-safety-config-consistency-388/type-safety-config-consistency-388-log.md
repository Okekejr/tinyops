# Type Safety, Config Consistency Implementation Log

## Session: 2026-05-11

### Work Completed
- Phase 1: JSONB validation in worker-main.ts — Zod schemas, safeParse replacements, purge type fix, sanitizeExecutionError pattern
- Phase 2: Vercel provider response validation — Zod schemas, parseResponse helper, all casts replaced
- Phase 3: Webhook delivery status constants — added REJECTED/DISABLED/DUPLICATE, exported type, replaced all 11 raw strings + test file
- Phase 4: Centralized configuration — added port/redisUrl/http to appConfig, replaced process.env in main.ts, replaced hardcoded timeouts in base.provider, integrations.service, slack.provider
- Phase 5: Throttle guard standardization — all 7 guards typed Response, 4 guards migrated from HttpException to AppException with ErrorCode.RATE_LIMITED, removed response.setHeader (centralized in GlobalExceptionFilter), added Retry-After header in exception filter

### Modified Files
- `apps/api/src/worker-main.ts` — Zod schemas, safeParse, appConfig
- `apps/api/src/modules/integrations/providers/vercel.provider.ts` — Zod schemas, parseResponse
- `apps/api/src/modules/integrations/providers/vercel.provider.test.ts` — Added uid to mock data
- `packages/shared/src/constants/webhook-delivery-status.ts` — Added REJECTED, DISABLED, DUPLICATE + type
- `packages/shared/src/index.ts` — Export WebhookDeliveryStatus type
- `apps/api/src/modules/webhooks/webhook.service.ts` — Import + use WEBHOOK_DELIVERY_STATUS constants
- `apps/api/src/modules/webhooks/webhook.service.test.ts` — Use constants in assertions
- `apps/api/src/common/app-config.ts` — Added port, redisUrl, http
- `apps/api/src/main.ts` — Use appConfig.redisUrl, appConfig.port
- `apps/api/src/modules/integrations/base.provider.ts` — Use appConfig.http.defaultTimeoutMs
- `apps/api/src/modules/integrations/integrations.service.ts` — Use appConfig.http.healthCheckTimeoutMs
- `apps/api/src/modules/integrations/integrations.service.test.ts` — Added http to appConfig mock
- `apps/api/src/modules/integrations/providers/slack.provider.ts` — Use appConfig.http.fileUploadTimeoutMs
- `apps/api/src/common/guards/simple-throttle.guard.ts` — AppException + ErrorCode.RATE_LIMITED
- `apps/api/src/common/guards/account-deletion-throttle.guard.ts` — Typed Response, AppException
- `apps/api/src/common/guards/unsubscribe-throttle.guard.ts` — Typed Response, AppException
- `apps/api/src/common/guards/resend-webhook-throttle.guard.ts` — Typed Response, AppException
- `apps/api/src/common/guards/integrations-public-throttle.guard.ts` — Typed Response, removed setHeader
- `apps/api/src/common/guards/transfer-undo-throttle.guard.ts` — Typed Response, removed setHeader
- `apps/api/src/common/guards/preview-check-throttle.guard.ts` — Typed Response, removed setHeader
- `apps/api/src/common/exception-filter.ts` — Centralized Retry-After header

### Decisions Made
- Used `z.array(VercelDeploymentSchema)` (required) instead of `.default([])` to avoid TypeScript inference issues with Zod defaults
- Cast `conditionConfig as { check; operator; value: unknown }` at evaluateCondition call site because `z.unknown()` makes the field optional in Zod's output type
- Used `_response: Response` (prefixed underscore) for guards that no longer use the response object directly
- Standardized all guard error details to `{ retryAfter, retryAt }` pattern (seconds + ISO timestamp)

### Verification
- TypeScript compilation: passes (only pre-existing auth.controller.ts error unrelated to #388)
- Tests: 1987/1987 API tests pass, 326/326 shared tests pass
- Shared package build: succeeds

### Next Steps
- Ready for commit (awaiting user instruction)
