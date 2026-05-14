# Validation Security Hardening Implementation Log

## Session: 2026-05-11

### Starting Point
- Branch: feature/issue-386 (fresh from main)
- Plan: docs/projects/validation-security-hardening/implementation-plan.md
- All 6 phases to implement, starting with Phase 1 (P0: test() ownership check)

### Work Completed

#### Phase 1: Rule test() Endpoint Ownership Check (P0)
- Backend: Added ownership check to `apps/api/src/modules/rules/rules.controller.ts` after rule existence check
- Frontend: Added `role` to usePermissions destructuring, `showTestConfirm`/`testRunning` state, `canTestRule` derived permission, `executeTest` function with 403 handling, permission-gated button with Tooltip for disabled state, ConfirmationModal for live rules

#### Phase 2: Unsubscribe Token Format Validation (P1)
- Backend: Added `/^[a-f0-9]{64}$/` regex check at start of `resolveToken()` in `unsubscribe.controller.ts`
- Frontend: Added client-side format check in `fetchPreferences()` with malformed error state UI (amber icon, helpful copy about truncated links, Settings redirect)

#### Phase 3: webhookRateLimit Zod Schema (P2)
- Backend: Added `webhookRateLimitSchema` to `rule-body.dto.ts`, replaced inline validation in `rules.controller.ts` with `validate(webhookRateLimitSchema, body)`
- Frontend: Rewrote `rate-limit-config.tsx` — removed raw `parseInt` (QR-003), added preset chips (60/120/300) with animated layout indicator, `Number()` + `Number.isInteger()` validation, AnimatePresence error messages

#### Phase 4: Pack Activation — Remove .passthrough() (P3)
- Backend: Rewrote `activate-pack.dto.ts` with `.strict()` and full field enumeration per pack type
- Backend: Added `cost-guard` routing branch in `packs.controller.ts`
- Frontend: Fixed `handleActivate` in `pack-onboarding.tsx` — conditional field inclusion per pack type, error surfacing via `showErrorToast()` instead of silent swallowing

#### Phase 5: Security Config Zod Schema (P4)
- Backend: Added `securityConfigSchema` to `packages/shared/src/validation/auth-schema.ts` with `.strict()`
- Backend: Replaced inline validation in `auth.controller.ts` with `validate(securityConfigSchema, body)`

#### Phase 6: Token Case Normalization Fix (P5)
- Backend: Reordered validation in `account.controller.ts` — validate raw token first with `/i` flag, then normalize to lowercase after validation passes

### Commits
- (none yet — awaiting user instruction)

### Files Modified
- `apps/api/src/modules/rules/rules.controller.ts` — ownership check + webhookRateLimit schema
- `apps/api/src/modules/rules/dto/rule-body.dto.ts` — webhookRateLimitSchema added
- `apps/api/src/modules/notifications/unsubscribe.controller.ts` — hex format validation
- `apps/api/src/modules/packs/dto/activate-pack.dto.ts` — strict schemas with full fields
- `apps/api/src/modules/packs/packs.controller.ts` — cost-guard routing branch
- `apps/api/src/modules/auth/auth.controller.ts` — securityConfigSchema replace
- `apps/api/src/modules/account/account.controller.ts` — token validation reorder
- `packages/shared/src/validation/auth-schema.ts` — securityConfigSchema added
- `apps/web/src/app/(dashboard)/rules/[id]/page.tsx` — ownership gating, test confirm modal
- `apps/web/src/app/unsubscribe/[token]/page.tsx` — malformed token error state
- `apps/web/src/components/rules/rate-limit-config.tsx` — presets, QR-003, validation
- `apps/web/src/components/onboarding/pack-onboarding.tsx` — conditional fields, error handling

### Decisions Made
- Used `ApiError` instance check with `.status === 403` for test permission errors (consistent with existing pattern)
- Used `Link2` icon for malformed token state (plan said `LinkIcon` but `Link2` is the lucide equivalent)
- Kept pre-existing TS errors in integrations module untouched (unrelated to this issue)

### Issues Encountered
- Shared package needed rebuild (`pnpm --filter @tinyops/shared build`) for API to resolve new export
- All TS errors in modified files resolved cleanly

### Next Steps
- All 6 phases implemented (backend + frontend)
- Ready for commit when user instructs
- Tests to be written per plan's testing strategy (deferred to user direction)
