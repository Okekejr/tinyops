# Security Validation & Rate Limiting Implementation Log

## Session: 2026-05-05

### Starting State
- Branch: `fix/issue-303` (created from main)
- Plan reviewed and approved through 2 review loops + audit
- All 7 phases planned, phases 1-3 are independent

### Work Completed
- Phase 1: Token format validation (`/^[a-f0-9]{64}$/` with lowercase normalization) + AccountDeletionThrottleGuard (5/hour/IP) + WARN logging on failed token lookup
- Phase 2: Webhook type-safe rate limit access (replaced `(rule as any).webhookRateLimit` with type guard + WARN logging on invalid fallback)
- Phase 3: UnsubscribeThrottleGuard (20/min, SHA-256 token hash key) + QR-001 fix (batchDisableNonMandatory replaces sequential loop)
- Phase 4: Audit logging for preference changes — `updatedBy`/`updatedVia` columns in schema, NOTIFICATION_UPDATE_SOURCES shared constants, updatePreference accepts source tracking, batchDisableNonMandatory writes audit event, AuditWriterService provided in notifications module
- Phase 5: Email alert on preference change via unsubscribe token — preference-change-alert.tsx template, suppression check (1hr/user+org), fire-and-forget with ERROR-level catch (QR-009), injected SuppressionService + EmailQueueService into UnsubscribeController
- Phase 6 (backend): resendDeletionEmail endpoint + service method, revokeUnsubscribeToken endpoint + service method
- Pre-req: AuditWriter `actorId` changed to `string | null` (matches DB schema)
- All TypeScript + email package compile cleanly (zero errors)

- Phase 6 (frontend): 429 cooldown UI (amber banner + countdown + disabled toggles), "Default" badge on rate-limit-config component
- Phase 7: Security activity endpoint (cursor pagination, period filters, limit cap) + SecurityActivity frontend component (card-based, severity icons, expandable guidance, period filter)

### All Packages Pass TypeScript
- @tinyops/shared: builds clean
- @tinyops/db: builds clean
- @tinyops/email: builds clean
- @tinyops/api: tsc --noEmit passes
- @tinyops/web: tsc --noEmit passes

### Commits
- (none — waiting for explicit user instruction per project rules)

### Decisions Made
- Starting with Phase 1 (account deletion token validation + throttle guard)
- Will implement Phases 1, 2, 3 sequentially since they're independent

### Files Created
- `apps/api/src/common/guards/account-deletion-throttle.guard.ts`
- `apps/api/src/common/guards/unsubscribe-throttle.guard.ts`

### Files Modified
- `apps/api/src/modules/account/account.controller.ts` (token validation + guard)
- `apps/api/src/modules/account/account.service.ts` (WARN logging on failed lookup)
- `apps/api/src/modules/webhooks/webhook.service.ts` (type-safe rate limit)
- `apps/api/src/modules/notifications/unsubscribe.controller.ts` (guard + batch fix)
- `apps/api/src/modules/notifications/notifications.service.ts` (batchDisableNonMandatory + `not` import)
- `apps/api/src/common/services/audit-writer.service.ts` (actorId nullable)

### Next Steps
- Phase 4: Audit logging for preference changes (updatedBy/updatedVia columns + migration)
- Phase 5: Email alerts on preference change via unsubscribe token
- Phase 6: Frontend hardening (resend deletion, revoke tokens, 429 handling, Default badge)
- Phase 7: Security activity page
