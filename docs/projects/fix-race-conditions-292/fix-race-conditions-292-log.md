# Fix Race Conditions #292 Implementation Log

## Session: 2026-05-05

### Work Starting
- Implementing all 4 phases of the race condition fixes
- Phase 1: Billing Redis connection leak (P0)
- Phase 2: PR Health snooze data loss (P1)
- Phase 3: Org slug duplication (P2)
- Phase 4: Export rate limit hardening (P3)

### Work Completed

#### Phase 1: Billing Redis Connection Leak (P0) ✅
- Modified: `apps/api/src/modules/billing/billing.service.ts` — replaced manual IORedis/Queue creation with `@InjectQueue('payment-failure-emails')` DI
- Modified: `apps/api/src/modules/billing/billing.module.ts` — added `BullModule.registerQueue({ name: 'payment-failure-emails' })`
- Added `jobId` for idempotency, `removeOnComplete: { count: 10 }`, `removeOnFail: { count: 5 }`

#### Phase 2: PR Health Snooze Data Loss (P1) ✅
- Modified: `apps/api/src/modules/pr-health/pr-health.service.ts` — SQL CASE in onConflictDoUpdate preserves snoozed/dismissed statuses
- Added expired snooze cleanup query after the resolve step
- Added `gt` to drizzle-orm imports
- Added `getSnoozedFindings()` and `wakeFinding()` methods
- Modified: `apps/api/src/modules/pr-health/pr-health.controller.ts` — added `GET findings/snoozed` and `POST findings/:id/wake` endpoints
- Modified: `apps/web/src/lib/api-client.ts` — added `wakeFinding` and `getSnoozedFindings` methods
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — updated snooze toast
- Modified: `apps/web/src/components/pr-health/alert-card.tsx` — removed `stale_pr` gate on snooze button

#### Phase 3: Org Slug Duplication (P2) ✅
- Modified: `apps/api/src/modules/organizations/organizations.service.ts` — wrapped update in try/catch for `organizations_slug_unique` constraint, throws 409
- Modified: `apps/web/src/components/settings/organization-tab.tsx` — enhanced toast with reassurance message

#### Phase 4: Export Rate Limit Hardening (P3) ✅
- Modified: `apps/api/src/modules/export/export.service.ts` — on constraint violation, returns existing export instead of throwing

### Build Verification
- API build: Zero errors in modified modules (pre-existing errors in system-health, schedules, rules unrelated)
- Web build: Zero errors in modified files (pre-existing OpsHealthResponse type issue unrelated)

### Decisions Made
- Kept `removeOnComplete: { count: 10 }` over `true` for codebase consistency and operational visibility
- Added `removeOnFail: { count: 5 }` to prevent permanently blocked jobIds
- Used `err.message.includes('organizations_slug_unique')` for slug constraint detection (matches existing export service pattern)
- Returned existing export with same `{ exportId, status }` shape on dedup (frontend-compatible)
- Expanded snooze to all rule types (removed stale_pr frontend gate)

#### Phase 2 Frontend (Steps 5, 8-11) ✅
- Modified: `packages/shared/src/types/pr-health.ts` — added `snoozedUntil?: string | null` to Finding interface
- Modified: `apps/web/src/app/(dashboard)/dashboard/pr-health/page.tsx` — added snoozedFindings state, loadData integration, handleWake, collapsible snoozed section with AnimatePresence, context-aware empty state, Moon/ChevronDown icons
- Modified: `apps/web/src/components/pr-health/alert-card.tsx` — full rewrite: added snoozed prop, onWake prop, Restore button with spinner, Moon icon for snoozed, saturate-50 pending fix, bg-surface-secondary/30 tint, clamped animation delay

#### Phase 4 Frontend (Steps 3-4) ✅
- Modified: `apps/web/src/components/settings/export-card.tsx` — added 'submitting' state to type union, immediate disable on click, dialog stays open during submitting, button shows "Requesting..."

### Build Verification (Final)
- API build: Zero errors in modified modules
- Web build: Zero new errors (only pre-existing OpsHealthResponse type issue)

### All Implementation Complete
- Phase 1: Billing Redis ✅
- Phase 2: PR Health Snooze (backend + frontend) ✅
- Phase 3: Org Slug ✅
- Phase 4: Export (backend + frontend) ✅

### Next Steps
- No commits made — waiting for explicit user instruction
