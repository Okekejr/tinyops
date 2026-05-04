# Digest Status Endpoint #252 Implementation Log

## Session: 2026-05-04

### Work Completed
- Phase 1: Backend endpoints + service + API client
  - Added `getDigestStatus()` to NotificationsService (5 parallel queries, hasDigestPreference with override check)
  - Added `sendTestDigest()` to NotificationsService (matches digest.processor template shape exactly)
  - Added `@Get('digest-status')` to NotificationsController
  - Added `@Post('send-test-digest')` with in-memory rate limiting (5min per user, periodic cleanup)
  - Extended API client with both new methods and widened response type
- Phase 2: Shared utility + DigestStatusCard component
  - Created `format-digest-time.ts` with `formatScheduledTime` and `formatNextDigest` (lastSentAt-aware)
  - Created `digest-status-card.tsx` with 5 states (active, scheduled, not-configured, loading, error)
  - Added `digest-pulse` keyframe to globals.css (opacity-only)
  - Includes: InlineError compact for errors, aria-busy/aria-expanded, compact mode, delivery history, local timezone hint
- Phase 3: Frontend integration
  - Replaced inline digest status in notifications-tab.tsx with DigestStatusCard
  - Added sendTestDigest handler with 30s cooldown
  - Added first-digest-configured toast (checks local preferences, not API defaults)
  - Fixed UTC footer copy → org timezone via formatScheduledTime
  - Added Daily digest option title tooltip
  - Updated notifications/page.tsx: widened state type, added error state with retry, dynamic timezone text
  - Updated notification-center.tsx: added apiClient import, digest fetch on dropdown open, dynamic "Next digest" text
- Phase 4: Send test digest (backend done in Phase 1, frontend wiring done in Phase 3)
- Phase 5: Local timezone display (getLocalEquivalent built into DigestStatusCard)

### Verification
- TypeScript: Both `@tinyops/api` and `@tinyops/web` compile clean (tsc --noEmit)
- ESLint: All changed files pass lint
- Grep: No hardcoded "9 AM" or "(UTC)" in consumer files

### Files Created
- `apps/web/src/lib/format-digest-time.ts`
- `apps/web/src/components/settings/digest-status-card.tsx`

### Files Modified
- `apps/api/src/modules/notifications/notifications.service.ts` (added organizations import, getDigestStatus, sendTestDigest)
- `apps/api/src/modules/notifications/notifications.controller.ts` (added digest-status GET, send-test-digest POST with rate limiting)
- `apps/web/src/lib/api-client.ts` (widened getDigestStatus type, added sendTestDigest method)
- `apps/web/src/components/settings/notifications-tab.tsx` (DigestStatusCard integration, toast, footer fix, dropdown title)
- `apps/web/src/app/(dashboard)/notifications/page.tsx` (widened type, error state, dynamic timezone)
- `apps/web/src/components/notifications/notification-center.tsx` (apiClient import, dynamic digest info)
- `apps/web/src/app/globals.css` (digest-pulse keyframe)

### Commits
- (none — awaiting user instruction)

- Phase 6: Tests
  - Added 10 new tests to notifications.service.test.ts (7 for getDigestStatus, 3 for sendTestDigest)
  - Fixed mock resolution order for Promise.all queries (sync .limit() vs async .then() ordering)
  - Added `organizations` and `name` field to DB mock
  - All 35 service tests pass, full API suite: 1240/1240 pass

### Next Steps
- User to review and decide on commit/push
