# Credential Leak Fix #363 Implementation Log

## Session: 2026-05-11

### Work Completed
- Phase 1: Fixed `.returning()` calls with explicit column selection AND replaced `{ ...updated }` spreads with explicit property construction for defense-in-depth
- Phase 2: Added 2 regression tests to existing test file asserting credentials/orgId are absent from connect response
- Modified: `apps/api/src/modules/integrations/integrations.service.ts`
- Modified: `apps/api/src/modules/integrations/integrations.service.test.ts`

### Decisions Made
- Used explicit property construction (`{ id: updated.id, ... }`) instead of object spread (`{ ...updated }`) — the mock doesn't simulate Drizzle column filtering, so spread would pass through extra fields at test-time. Explicit construction guarantees no leaking regardless of what the DB layer returns.
- This is a stronger fix than the plan originally specified (which only changed `.returning()` column selection). The combination of column selection + explicit construction provides two layers of defense.

### Verification
- All 182 tests pass across 9 test files in the integrations module
- TypeScript compilation passes with zero errors
- New regression tests confirmed: they fail when the fix is reverted (red-green validated)

### Next Steps
- Awaiting user instruction to commit and push
