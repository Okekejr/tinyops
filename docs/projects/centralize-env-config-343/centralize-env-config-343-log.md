# Centralize process.env → appConfig Implementation Log

## Session: 2026-05-07

### Work Completed
- Phase 1: Expanded `app-config.ts` with StorageConfig interface, `getStorageConfig()`, `isStorageConfigured()`, and `resendWebhookSecret` getter
- Phase 2: Fixed all 3 violating services:
  - `security-alert.service.ts`: replaced `process.env.NEXT_PUBLIC_APP_URL ?? 'https://tinyops.cc'` with `appConfig.frontendUrl`
  - `storage.service.ts`: replaced constructor + `isConfigured()` with `appConfig.storage` and `appConfig.isStorageConfigured`
  - `resend-webhook.service.ts`: replaced `process.env.RESEND_WEBHOOK_SECRET` with `appConfig.resendWebhookSecret`
- Phase 3: Created `app-config.test.ts` (9 tests, all passing). Verified existing resend-webhook tests pass unchanged (no mock needed).
- Phase 4: Updated `eslint.config.mjs` with `process.env` ban rule + allowlist for bootstrap/infra/not-yet-migrated files

### Files Created
- `apps/api/src/common/app-config.test.ts`
- `docs/projects/centralize-env-config-343/implementation-plan.md`
- `docs/projects/centralize-env-config-343/centralize-env-config-343-log.md`

### Files Modified
- `apps/api/src/common/app-config.ts` — expanded with storage + webhook config
- `apps/api/src/modules/auth/security-alert.service.ts` — fixed URL bug
- `apps/api/src/common/services/storage.service.ts` — uses appConfig
- `apps/api/src/modules/resend-webhook/resend-webhook.service.ts` — uses appConfig
- `apps/api/eslint.config.mjs` — added process.env lint rule

### Verification Results
- 73 test files pass (1390 tests)
- Lint passes (0 errors, 1 unrelated warning)
- Zero `process.env` in the 3 fixed files
- Type errors are pre-existing (12 in enforcement-gap.service.ts on main)

### Decisions Made
- Added `src/**/*.test.ts` and `src/**/*.spec.ts` to ESLint allowlist (tests legitimately need `process.env`)
- Did NOT add `vi.mock` for appConfig in resend-webhook test — existing `vi.stubEnv` pattern works because appConfig uses getters that read process.env live

### Next Steps
- Awaiting user instruction to commit and push
