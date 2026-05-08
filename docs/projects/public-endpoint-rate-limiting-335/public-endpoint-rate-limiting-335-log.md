# Public Endpoint Rate Limiting Implementation Log

## Session: 2026-05-07

### Work Completed

- **Phase 1.1**: Fixed @Public() decorator on TransferUndoController (method-level)
- **Phase 1.2**: Created TransferUndoThrottleGuard with progressive lockout, dual-key (per-IP + global), Lua scripts, in-memory fallback
- **Phase 1.3**: Added Redis injection to TeamService, grace period helper, blocked attempts counter, grace-adjusted expiry in getUndoInfo/undoTransfer
- **Phase 1.4**: Created TransferUndoSecurityListener for brute-force event handling
- **Phase 2.1**: Created ResendWebhookThrottleGuard (100/min, HttpException)
- **Phase 2.2**: Applied guard to ResendWebhookController
- **Phase 2.3**: Created IntegrationsPublicThrottleGuard (60/min, AppException)
- **Phase 2.4**: Applied guard to integrations getChecks/getActions with Cache-Control headers
- **Phase 2.6**: Registered all guards in their respective modules
- **Phase 3.1-3.7**: Rewrote transfer-undo frontend with rate_limited state, network_error state, countdown timer, expiry countdown, double-click protection, session-aware redirect, post-undo security summary
- **Phase 4.2**: Added security.rate_limit_exceeded to SECURITY_EVENT_LABELS, SEVERITY, and GUIDANCE
- **Phase 5.1-5.4**: All module wiring complete (guards + listener registered in TeamModule, ResendWebhookModule, IntegrationsModule)

### Files Created
- `apps/api/src/common/guards/transfer-undo-throttle.guard.ts`
- `apps/api/src/common/guards/resend-webhook-throttle.guard.ts`
- `apps/api/src/common/guards/integrations-public-throttle.guard.ts`
- `apps/api/src/modules/team/transfer-undo-security.listener.ts`
- `apps/web/src/app/transfer-undo/countdown-timer.tsx`
- `apps/web/src/app/transfer-undo/expiry-countdown.tsx`

### Files Modified
- `apps/api/src/modules/team/transfer-undo.controller.ts` — Added @Public() + @UseGuards()
- `apps/api/src/modules/team/team.service.ts` — Redis injection, grace period, blocked attempts
- `apps/api/src/modules/team/team.module.ts` — Registered guard + listener
- `apps/api/src/modules/resend-webhook/resend-webhook.controller.ts` — Added @UseGuards()
- `apps/api/src/modules/resend-webhook/resend-webhook.module.ts` — Registered guard
- `apps/api/src/modules/integrations/integrations.controller.ts` — Added @UseGuards() + @Header() + import
- `apps/api/src/modules/integrations/integrations.module.ts` — Registered guard
- `apps/web/src/app/transfer-undo/page.tsx` — Full rewrite with rate limit UX
- `apps/web/src/lib/api-client.ts` — Updated undoTransfer return type
- `packages/shared/src/constants/security-events.ts` — Added rate_limit_exceeded entries

### Verification
- TypeScript: No errors in our files (pre-existing errors in unrelated modules)
- ESLint: All new/modified files pass
- No commits made (per user instruction)

### Decisions Made
- Used Lua scripts for all atomic Redis operations (INCR+EXPIRE, grace accumulation)
- Used fire-and-forget pattern with log.warn for non-critical Redis writes (blocked counter, grace period)
- Frontend uses absolute time comparison for countdowns (immune to tab-backgrounding)
- Replaced ShieldAlert with Shield in confirm state (less alarming)
- Emergency fallback section only shows when windowPausedUntil is missing AND tier >= 3

### Next Steps
- Tests (Phase 1 & 2 guard unit tests, Phase 3 component tests) — when user requests
- Commit when user says so
