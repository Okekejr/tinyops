# PR Health Digest Fix Implementation Log

## Session: 2026-05-04

### Starting State
- Branch: `feature/issue-260`
- Plan: `docs/projects/pr-health-digest-fix-260/implementation-plan.md`
- 7 phases to implement
- All reviews passed (senior, consumer, UX, validation) with zero blockers
- Audit passed with 1 bug found and fixed (f.detail null coercion)

### Work Completed

- **Phase 1**: Fixed `url: undefined` -> `f.url` with fallback URL. Fixed em-dash in subject line to colon format with score-based urgency.
- **Phase 2**: Created `pr-health-digest.processor.ts` (@Processor/WorkerHost). Created `pr-health-digest.scheduler.ts` (OnModuleInit, cron 0 9 * * *). Updated `pr-health.module.ts` with new providers + BullMQ queue + NotificationsModule import. Deleted standalone `workers/pr-health-digest.worker.ts`.
- **Phase 3**: Injected NotificationsService into digest service. Expanded org query to include name. Added unsubscribe token hard gate + frequency options. Added author attribution (plain name, no @). Added overflowCount. Updated template props (overflowCount, orgName, roleName, frequencyOptions). Exported FrequencyOptions from layout.tsx.
- **Phase 4**: Replaced AlertBox with Row/Column layout. Added severity dots per rule type. Middle dot separator. Mobile tap targets (12px margin, 22px lineHeight, 4px padding). Removed AlertBox import.
- **Phase 5**: Per-member delivery via orgMembers query. Notification preference filtering (emailEnabled + emailFrequency). Per-member error isolation (try/catch). Unsubscribe hard gate per member. Deduplication via lastAlertedAt. roleName passed to Layout.
- **Phase 6**: Progressive urgency styling (scoreSeverity: <60 danger, <80 warning, >=80 info). Extracted IssuesSection component. Empty state with merged PR count.
- **Phase 7**: Grouped issues by rule type (RULE_LABELS). Per-group cap of 2 when 3+ groups. IssueGroup interface. issueGroups in PreviewProps.

### Files Created
- `apps/api/src/modules/pr-health/pr-health-digest.processor.ts`
- `apps/api/src/modules/pr-health/pr-health-digest.scheduler.ts`

### Files Modified
- `apps/api/src/modules/pr-health/pr-health-digest.service.ts` (full rewrite)
- `apps/api/src/modules/pr-health/pr-health.module.ts` (added imports + providers)
- `packages/email/src/templates/pr-health-digest.tsx` (full rewrite)
- `packages/email/src/components/layout.tsx` (exported FrequencyOptions)

### Files Deleted
- `apps/api/src/workers/pr-health-digest.worker.ts`

### Verification
- `pnpm --filter @tinyops/email test`: 110 tests passed (all templates including pr-health-digest)
- `pnpm --filter @tinyops/email typecheck`: clean
- `pnpm --filter @tinyops/api typecheck`: 4 pre-existing errors in pr-health.controller.ts (confirmed same on base branch, not introduced by this work)
- `createPrHealthDigestWorker` grep: zero references remaining
- No `>undefined<` in rendered email HTML
- No `borderLeft: 3px` patterns in rendered HTML

### Decisions Made
- Implemented all 7 phases in a single pass since they all modify the same 2 primary files (service + template)
- Used `f.detail ?? ''` to prevent "null" string coercion (audit finding)
- IssueRow extracted as a separate component for reuse in both grouped and flat layouts
