# GitHub Repo Picker Implementation Log

## Session: 2026-04-26

### Work Completed

**Phase 1: Backend — GitHub Provider & API Endpoint**
- Updated `BaseProvider` abstract class — new signatures for `validateCredentials` (returns `{ valid, enriched }`), `fetchData`/`executeAction` (accept `context?: { repo? }`)
- Rewrote `GitHubProvider` — added `listRepos()`, enhanced `validateCredentials()` with classic/fine-grained PAT handling, `resolveRepo()` helper, 404 error handling
- Updated all other providers (Vercel, Slack, Supabase, Email) to match new abstract signatures
- Updated `IntegrationsService` — `connect()` uses enriched credentials, stores `hasLegacyRepo` in config, `fetchData`/`executeAction` pass context, added `listRepos()` and `checkHealth()` methods
- Updated `IntegrationsController` — added `GET :provider/repos` and `GET :provider/health` endpoints
- Updated `ExecutorService` — new `IntegrationBridge` interface with context, executor extracts repo from conditionConfig/actionConfig
- Updated `RulesController` test endpoint — threads repo from rule config through to service
- Updated `RuleValidatorService` — validates GitHub rules require repo on create/update
- Added `GitHubRepo`, `ValidateCredentialsResult` to shared types
- Added `repo` field to `ConditionConfig`, `ActionConfig`, Zod schemas

**Phase 3: Frontend — Connection Modal Simplification**
- Removed `repo` field from GitHub connection — now PAT only
- Added scope hint "Requires repo scope" inline
- Added success state with username after connection ("Connected as @username")
- Added health indicator dot on integration cards (green/red)
- Added legacy repo info banner for existing connections
- Updated API client with `getGitHubRepos()` and `checkIntegrationHealth()`

**Phase 4: Frontend — Repo Picker in Rule Builder**
- Created `useGitHubRepos` hook — fetching, debounced search, pagination, caching, error classification, recently used repos, slow connection detection
- Created `RepoPickerCombobox` component — WAI-ARIA combobox, keyboard navigation, skeleton loading, empty/error states, stagger animations, prefers-reduced-motion, 44px touch targets
- Integrated into `ConditionEditor` — shows repo picker when GitHub selected, 3-column grid layout
- Integrated into `ActionPicker` — shows repo picker when GitHub selected

### Files Modified
- `packages/shared/src/types/integration.ts` — added GitHubRepo, ValidateCredentialsResult
- `packages/shared/src/types/rule.ts` — added repo to ConditionConfig, ActionConfig
- `packages/shared/src/validation/rule-schema.ts` — added repo to Zod schemas
- `apps/api/src/modules/integrations/base.provider.ts` — updated abstract signatures
- `apps/api/src/modules/integrations/providers/github.provider.ts` — full rewrite
- `apps/api/src/modules/integrations/providers/vercel.provider.ts` — signature updates
- `apps/api/src/modules/integrations/providers/slack.provider.ts` — signature updates
- `apps/api/src/modules/integrations/providers/supabase.provider.ts` — signature updates
- `apps/api/src/modules/integrations/providers/email.provider.ts` — signature updates
- `apps/api/src/modules/integrations/integrations.service.ts` — full rewrite
- `apps/api/src/modules/integrations/integrations.controller.ts` — added endpoints
- `apps/api/src/modules/engine/executor.service.ts` — bridge interface + repo threading
- `apps/api/src/modules/rules/rules.controller.ts` — repo context in test endpoint
- `apps/api/src/modules/rules/rule-validator.service.ts` — GitHub repo validation
- `apps/web/src/lib/api-client.ts` — added getGitHubRepos, checkIntegrationHealth
- `apps/web/src/app/(dashboard)/integrations/page.tsx` — simplified modal, health indicator, legacy banner
- `apps/web/src/components/rule-builder/condition-editor.tsx` — repo picker integration
- `apps/web/src/components/rule-builder/action-picker.tsx` — repo picker integration

### Files Created
- `apps/web/src/hooks/use-github-repos.ts` — custom hook
- `apps/web/src/components/rule-builder/repo-picker.tsx` — RepoPickerCombobox component

### Build Status
- All 4 packages build successfully with zero errors and zero warnings

### Phase 2: Backend Tests — Completed
- Rewrote `github.provider.test.ts` — 24 tests covering: listRepos (6), validateCredentials (6), fetchData (6), executeAction (4), basics (2)
- Fixed `email.provider.test.ts`, `slack.provider.test.ts`, `vercel.provider.test.ts` — updated for new `{ valid, enriched }` return type
- Updated `rule-validator.service.test.ts` — added `repo` to existing GitHub conditions, added 5 new tests for GitHub repo requirement validation
- Updated `rule-schema.test.ts` — added 4 tests for repo field in Zod schemas (condition, action, backward compat, empty string rejection)
- Result: **151 tests pass across 17 test files, zero failures**

### Test Summary
| File | Tests | Status |
|------|-------|--------|
| github.provider.test.ts | 24 | PASS |
| rule-validator.service.test.ts | 13 | PASS |
| rule-schema.test.ts | 13+ | PASS (shared package) |
| email.provider.test.ts | 7 | PASS |
| slack.provider.test.ts | 5 | PASS |
| vercel.provider.test.ts | 5 | PASS |
| All other existing tests | 97 | PASS (no regressions) |

### Next Steps
- Manual verification of the full flow in browser
- Create PR
