# Suggestions Data Integrity Implementation Log

## Session: 2026-05-19

### Work Completed
- Phase 1: Added `sourceTemplateId` column to rules schema + partial index. Generated migration 0053.
- Phase 2: Wired customized name through accept flow (controller body schema → service override → API client → CustomizeRuleSheet → page callbacks). Added `ruleName` + `alreadyAccepted` to shared type.
- Phase 3: Rewrote `getExistingRuleTemplates()` in collaborative analyzer to check `rules.sourceTemplateId` + accepted suggestions' dedup keys. Stores `sourceTemplateId` on rule creation for collaborative suggestions only.
- Phase 4: Replaced non-atomic exists/incr/expire with atomic Lua script (`BUDGET_INCR_SCRIPT`). Added `getBudget` method to service + endpoint in controller (between `dismissed` and `:id`).
- Phase 5: Added `FOR UPDATE` on suggestion row + rule rows. Made accept idempotent (fetches actual rule name). Added `alreadyAccepted` flag. Added 402 handling in frontend.
- Phase 6: Added budget state to page (three-state: undefined/null/object), budget API client method, localStorage dedup with TTL, placeholder + reset in customize sheet, pre-flight billing refresh.
- Phase 7: Added global accept guard (`acceptDisabled` prop), aria-describedby accessible hint, localStorage persistence in both accept paths.

### Files Modified
- `packages/db/src/schema/rules.ts` — added `sourceTemplateId` column + index
- `packages/db/src/migrations/0053_robust_golden_guardian.sql` — migration
- `packages/shared/src/types/suggestions.ts` — added `ruleName?`, `alreadyAccepted?` to response type
- `apps/api/src/modules/suggestions/suggestions.service.ts` — rewrote `accept()` with locking, overrides, sourceTemplateId, getBudget
- `apps/api/src/modules/suggestions/suggestions.controller.ts` — added acceptBodySchema, budget endpoint, body parsing
- `apps/api/src/modules/suggestions/ai/ai-budget.service.ts` — Lua script, atomic increment
- `apps/api/src/modules/suggestions/collaborative/collaborative.analyzer.ts` — fixed dedup logic
- `apps/web/src/lib/api-client.ts` — acceptSuggestion body param, getSuggestionsBudget
- `apps/web/src/components/suggestions/customize-rule-sheet.tsx` — callback type, name passthrough, placeholder, reset, pre-flight refresh
- `apps/web/src/components/suggestions/full-suggestion-card.tsx` — acceptDisabled prop
- `apps/web/src/app/(dashboard)/suggestions/page.tsx` — budget state, localStorage dedup, accept guard, toast improvements, 402 handling

### Decisions Made
- Used `CONFLICT` error code instead of inventing `ACCEPT_FAILED` (not in ErrorCode enum)
- Added type assertion (`as SuggestionAcceptResponse`) for idempotent return to satisfy TypeScript discriminated union inference
- Cast budget API response explicitly to satisfy strict typing between `Record<string, never>` and the budget type

### Build Verification
- `@tinyops/db build` — passes
- `@tinyops/shared build` — passes
- `@tinyops/api build` — passes (only pre-existing @aws-sdk/client-bedrock-runtime error)
- `@tinyops/web` type-check on changed files — passes (pre-existing @codemirror/language error blocks full build)

### Next Steps
- Migration needs to be applied to database when deploying
- Changelog entry to be created
