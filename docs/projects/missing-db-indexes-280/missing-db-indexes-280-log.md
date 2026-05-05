# Missing DB Indexes #280 Implementation Log

## Session: 2026-05-04

### Work Completed

- Phase 1: All 5 database indexes added to schema files
  - `deletion-requests.ts`: Added `(entityType, status)` composite index + refactored to table callback pattern
  - `users.ts`: Added partial index on `deletionConfirmToken` WHERE NOT NULL + refactored to table callback pattern
  - `executions.ts`: Added `(orgId, mode, startedAt)` composite index to existing array
  - `findings.ts`: Added `(orgId, lastAlertedAt)` composite index to existing array
  - `policy-webhook-deliveries.ts`: Added `(receivedAt)` standalone index to existing array
  - Migration generated: `0032_odd_boom_boom.sql` (also picks up pending data_exports/ownership_transfers tables)

- Phase 2: Policy webhook retention cron implemented
  - Modified: `apps/api/src/modules/policies/policy-webhook.service.ts` — added `lt`, `inArray` imports + `deleteOlderThan(days)` batched method
  - Created: `apps/api/src/modules/policies/policy-webhook-retention.scheduler.ts`
  - Created: `apps/api/src/modules/policies/policy-webhook-retention.processor.ts`
  - Modified: `apps/api/src/modules/policies/policies.module.ts` — registered queue, scheduler, processor

### Verification
- DB package TypeScript compilation: PASS (zero errors)
- Migration generation: PASS (5 CREATE INDEX statements confirmed)
- API package pre-existing TS errors: Not caused by this change (Drizzle type inference issue with soft-delete columns on organizations table — already present on main)

### Decisions Made
- Migration file `0032_odd_boom_boom.sql` includes additional pending schema (data_exports, ownership_transfers) that Drizzle detected as unsynced — this is expected and safe
- Retention cron scheduled at 4:30 AM UTC (30 min after deletion purge at 4:00 AM) to avoid overlapping DB load

### Next Steps
- Phase 3: Apply migration against database (requires DATABASE_URL)
- Awaiting user instruction to commit
