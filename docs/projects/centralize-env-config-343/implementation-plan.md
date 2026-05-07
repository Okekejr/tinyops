## AI Context Summary

- **Purpose**: Centralize all direct `process.env` reads into `appConfig` pattern, fixing QR-013 violations and an active URL bug
- **Use When**: Implementing issue #343 — consolidating env var access across 3 services
- **Key Components**: `app-config.ts`, `security-alert.service.ts`, `storage.service.ts`, `resend-webhook.service.ts`, ESLint config, CI workflow
- **Critical Dependencies**: Existing `appConfig` pattern in `apps/api/src/common/app-config.ts`
- **Common Patterns**: Centralized config with startup validation, ESLint `no-restricted-syntax` rules
- **Related Files**: `docs/context/quality-rules.md` (QR-013), `.github/workflows/ci.yml`

# Centralize process.env → appConfig (Issue #343)

## Skills To Be Used

- **manage-tests**: Phase 3 — writing unit tests for appConfig validation and updated services

## Overview

Three services read `process.env` directly with hardcoded fallbacks instead of using the centralized `appConfig` pattern, violating QR-013. One of these (`security-alert.service.ts`) reads the **wrong env var entirely** (`NEXT_PUBLIC_APP_URL` instead of `FRONTEND_URL`), causing security alert emails to link to production URLs in non-prod environments.

This plan consolidates all 3 services to use `appConfig`, centralizes env var access (with validation for required vars like `FRONTEND_URL`, graceful fallbacks for optional ones like storage/webhook), and adds CI enforcement to prevent future violations.

## Current State Analysis

### `app-config.ts` (the centralized config)
- **File**: `apps/api/src/common/app-config.ts`
- Currently only manages 2 values: `frontendUrl` and `apiUrl`
- Already has a good pattern: getter functions with validation (throws on missing `FRONTEND_URL` outside test)
- Needs expansion to cover storage and webhook configs

### Violations

| File | Line | Env Var(s) | Severity |
|------|------|-----------|----------|
| `modules/auth/security-alert.service.ts` | 129 | `NEXT_PUBLIC_APP_URL` | **BUG** — wrong var name |
| `common/services/storage.service.ts` | 23-31, 38-42 | 5 storage vars | Pattern violation |
| `modules/resend-webhook/resend-webhook.service.ts` | 13 | `RESEND_WEBHOOK_SECRET` | Pattern violation |

### Key Discoveries
- `app-config.ts:2-11` — already validates `FRONTEND_URL` with proper error message and test fallback
- `storage.service.ts:23-31` — uses `''` fallbacks, meaning misconfiguration fails silently
- `storage.service.ts:36-43` — has `isConfigured()` that re-reads all 5 env vars (redundant)
- `resend-webhook.service.ts:13-14` — gracefully handles missing secret (returns null Webhook), which is acceptable for optional services
- `eslint.config.mjs` — already uses `no-restricted-syntax`, making it easy to add a `process.env` rule
- `.github/workflows/ci.yml:29-30` — lint job already runs `pnpm turbo lint` on all PRs

## What We're NOT Doing

- No config management UI or dashboard
- Not centralizing ALL 37 `process.env` reads (billing, redis, encryption etc. are separate concerns for separate tickets)
- Not adding runtime config reloading
- Not changing how env vars are set in deployment
- Not touching `main.ts`, `app.module.ts`, or `worker-main.ts` bootstrapping code (those run before DI)

## Implementation Approach

Four phases, ordered by priority:
1. Expand `appConfig` with storage + webhook config (the foundation)
2. Fix all 3 services to use `appConfig` (the bug fix + pattern compliance)
3. Add tests for the new config and updated services
4. Add ESLint rule + CI enforcement to prevent regression

---

## Phase 1: Expand appConfig

### Overview
Add storage and webhook configuration to the centralized `app-config.ts` with proper startup validation.

### Implementation

#### 1. Expand `apps/api/src/common/app-config.ts`

**File**: `apps/api/src/common/app-config.ts`
**Changes**: Add storage config (with optional validation since storage is not required in all environments) and webhook secret config.

```typescript
function getFrontendUrl(): string {
  const url = process.env.FRONTEND_URL;
  if (!url) {
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
      return 'http://localhost:3000';
    }
    throw new Error(
      'FRONTEND_URL environment variable is required. Set it to your frontend origin (e.g., https://app.tinyops.cc).',
    );
  }
  return url;
}

function getApiUrl(): string {
  return process.env.API_URL ?? getFrontendUrl().replace('://', '://api.');
}

interface StorageConfig {
  bucket: string;
  publicUrl: string;
  endpoint: string;
  accessKey: string;
  secretKey: string;
}

function getStorageConfig(): StorageConfig {
  return {
    bucket: process.env.STORAGE_BUCKET ?? '',
    publicUrl: process.env.STORAGE_PUBLIC_URL ?? '',
    endpoint: process.env.STORAGE_ENDPOINT ?? '',
    accessKey: process.env.STORAGE_ACCESS_KEY ?? '',
    secretKey: process.env.STORAGE_SECRET_KEY ?? '',
  };
}

function isStorageConfigured(): boolean {
  return !!(
    process.env.STORAGE_ENDPOINT &&
    process.env.STORAGE_BUCKET &&
    process.env.STORAGE_ACCESS_KEY &&
    process.env.STORAGE_SECRET_KEY &&
    process.env.STORAGE_PUBLIC_URL
  );
}

export const appConfig = {
  get frontendUrl(): string {
    return getFrontendUrl();
  },
  get apiUrl(): string {
    return getApiUrl();
  },
  get storage(): StorageConfig {
    return getStorageConfig();
  },
  get isStorageConfigured(): boolean {
    return isStorageConfigured();
  },
  get resendWebhookSecret(): string | undefined {
    return process.env.RESEND_WEBHOOK_SECRET;
  },
};
```

**Design decisions:**
- Storage uses `''` fallbacks (same as current behavior) because storage is optional — not all environments need it
- `isStorageConfigured` replaces the method on `StorageService` that re-reads env vars
- `resendWebhookSecret` returns `undefined` when not set (preserving current graceful degradation)
- No startup crash for storage/webhook — they're optional services unlike `FRONTEND_URL`

### Success Criteria

#### Automated Verification:
- [ ] `pnpm turbo build` passes (type check)
- [ ] Existing tests still pass (`pnpm turbo test`)

#### Manual Verification:
- [ ] `appConfig.storage` returns correct values when env vars are set
- [ ] `appConfig.isStorageConfigured` returns false when any storage var is missing

---

## Phase 2: Fix All Three Services

### Overview
Replace all direct `process.env` reads in the 3 violating services with `appConfig` references.

### Implementation

#### 1. Fix security-alert.service.ts (P1 — active bug)

**File**: `apps/api/src/modules/auth/security-alert.service.ts`
**Changes**: Replace `process.env.NEXT_PUBLIC_APP_URL ?? 'https://tinyops.cc'` with `appConfig.frontendUrl`

At the top of the file, add import:
```typescript
import { appConfig } from '../../common/app-config';
```

Replace line 129:
```typescript
// BEFORE (wrong env var + hardcoded fallback):
const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://tinyops.cc';

// AFTER (correct, uses FRONTEND_URL via appConfig):
const appUrl = appConfig.frontendUrl;
```

#### 2. Fix storage.service.ts

**File**: `apps/api/src/common/services/storage.service.ts`
**Changes**: Replace constructor's direct env reads and `isConfigured()` method with `appConfig`.

At the top of the file, add import:
```typescript
import { appConfig } from '../app-config';
```

Replace constructor (lines 22-34):
```typescript
constructor() {
  const storage = appConfig.storage;
  this.bucket = storage.bucket;
  this.publicUrl = storage.publicUrl;

  this.client = new S3Client({
    endpoint: storage.endpoint || undefined,
    region: 'auto',
    credentials: {
      accessKeyId: storage.accessKey,
      secretAccessKey: storage.secretKey,
    },
  });
}
```

Replace `isConfigured()` method (lines 36-44):
```typescript
isConfigured(): boolean {
  return appConfig.isStorageConfigured;
}
```

#### 3. Fix resend-webhook.service.ts

**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.ts`
**Changes**: Replace direct `process.env.RESEND_WEBHOOK_SECRET` with `appConfig.resendWebhookSecret`.

At the top of the file, add import:
```typescript
import { appConfig } from '../../common/app-config';
```

Replace line 13:
```typescript
// BEFORE:
const secret = process.env.RESEND_WEBHOOK_SECRET;

// AFTER:
const secret = appConfig.resendWebhookSecret;
```

### Success Criteria

#### Automated Verification:
- [ ] `pnpm turbo build` passes
- [ ] `pnpm turbo test` passes
- [ ] `grep -r "process\.env" apps/api/src/modules/auth/security-alert.service.ts` returns no matches
- [ ] `grep -r "process\.env" apps/api/src/common/services/storage.service.ts` returns no matches
- [ ] `grep -r "process\.env" apps/api/src/modules/resend-webhook/resend-webhook.service.ts` returns no matches

#### Manual Verification:
- [ ] Security alert emails use correct URL based on `FRONTEND_URL` (not `NEXT_PUBLIC_APP_URL`)
- [ ] File uploads still work when storage is configured
- [ ] Resend webhook verification still works

---

## Phase 3: Tests

### Overview
Add unit tests for the expanded `appConfig` and verify existing tests still pass with the refactored services.

### Implementation

#### 1. Create `apps/api/src/common/app-config.test.ts`

**File**: `apps/api/src/common/app-config.test.ts`
**Environment**: This test modifies `process.env` and uses dynamic `import()` with `vi.resetModules()`. The API project uses the default `node` vitest environment, so no `// @vitest-environment` directive is needed.
**Tests to write:**

```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('appConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('frontendUrl', () => {
    it('returns FRONTEND_URL when set', async () => {
      process.env.FRONTEND_URL = 'https://staging.tinyops.cc';
      const { appConfig } = await import('./app-config');
      expect(appConfig.frontendUrl).toBe('https://staging.tinyops.cc');
    });

    it('throws when FRONTEND_URL is missing in non-test env', async () => {
      delete process.env.FRONTEND_URL;
      delete process.env.NODE_ENV;
      delete process.env.VITEST;
      const { appConfig } = await import('./app-config');
      expect(() => appConfig.frontendUrl).toThrow('FRONTEND_URL environment variable is required');
    });

    it('returns localhost fallback in test env', async () => {
      delete process.env.FRONTEND_URL;
      process.env.VITEST = 'true';
      const { appConfig } = await import('./app-config');
      expect(appConfig.frontendUrl).toBe('http://localhost:3000');
    });
  });

  describe('storage', () => {
    it('returns storage config from env vars', async () => {
      process.env.STORAGE_BUCKET = 'my-bucket';
      process.env.STORAGE_PUBLIC_URL = 'https://cdn.example.com';
      process.env.STORAGE_ENDPOINT = 'https://s3.example.com';
      process.env.STORAGE_ACCESS_KEY = 'key123';
      process.env.STORAGE_SECRET_KEY = 'secret456';
      const { appConfig } = await import('./app-config');
      expect(appConfig.storage).toEqual({
        bucket: 'my-bucket',
        publicUrl: 'https://cdn.example.com',
        endpoint: 'https://s3.example.com',
        accessKey: 'key123',
        secretKey: 'secret456',
      });
    });

    it('returns empty strings when storage vars are missing', async () => {
      const { appConfig } = await import('./app-config');
      expect(appConfig.storage.bucket).toBe('');
    });
  });

  describe('isStorageConfigured', () => {
    it('returns true when all storage vars are set', async () => {
      process.env.STORAGE_BUCKET = 'b';
      process.env.STORAGE_PUBLIC_URL = 'u';
      process.env.STORAGE_ENDPOINT = 'e';
      process.env.STORAGE_ACCESS_KEY = 'a';
      process.env.STORAGE_SECRET_KEY = 's';
      const { appConfig } = await import('./app-config');
      expect(appConfig.isStorageConfigured).toBe(true);
    });

    it('returns false when any storage var is missing', async () => {
      process.env.STORAGE_BUCKET = 'b';
      // Missing the rest
      const { appConfig } = await import('./app-config');
      expect(appConfig.isStorageConfigured).toBe(false);
    });
  });

  describe('resendWebhookSecret', () => {
    it('returns the secret when set', async () => {
      process.env.RESEND_WEBHOOK_SECRET = 'whsec_test123';
      const { appConfig } = await import('./app-config');
      expect(appConfig.resendWebhookSecret).toBe('whsec_test123');
    });

    it('returns undefined when not set', async () => {
      delete process.env.RESEND_WEBHOOK_SECRET;
      const { appConfig } = await import('./app-config');
      expect(appConfig.resendWebhookSecret).toBeUndefined();
    });
  });
});
```

#### 2. Verify existing `resend-webhook.service.test.ts` still works (NO changes needed)

**File**: `apps/api/src/modules/resend-webhook/resend-webhook.service.test.ts`
**Changes**: None required.

**Why no mock is needed**: The existing test uses `vi.stubEnv('RESEND_WEBHOOK_SECRET', 'whsec_test123')` + `vi.resetModules()` + dynamic `import()`. After the refactor, the service constructor calls `appConfig.resendWebhookSecret`, which is a **getter** that reads `process.env.RESEND_WEBHOOK_SECRET` live. Since `vi.stubEnv` sets the env var before `createService()` reimports the module, the getter sees the stubbed value through `process.env`. The existing pattern works unchanged.

**Do NOT add a `vi.mock('../../common/app-config', ...)`** — it would conflict with the `vi.stubEnv` + `vi.resetModules()` pattern already in use (the mock would freeze the value, preventing the "empty secret" test case at line 81 from working correctly).

### Success Criteria

#### Automated Verification:
- [ ] `pnpm vitest run apps/api/src/common/app-config.test.ts` — all tests pass
- [ ] `pnpm vitest run apps/api/src/modules/resend-webhook/resend-webhook.service.test.ts` — still passes
- [ ] `pnpm turbo test` — full suite passes

---

## Phase 4: CI Enforcement (Prevent Regression)

### Overview
Add an ESLint rule that bans `process.env` access outside of `app-config.ts`, ensuring no future violations.

### Implementation

#### 1. Add ESLint rule to `apps/api/eslint.config.mjs`

**File**: `apps/api/eslint.config.mjs`
**Changes**: Add `no-restricted-syntax` rule targeting `process.env` member expressions, with an override block that allowlists files that legitimately need direct `process.env` access (bootstrap, infra, and not-yet-migrated services).

**This is the single, definitive config to implement:**

```javascript
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**'] },
  {
    files: ['src/**/*.ts'],
    extends: [tseslint.configs.base],
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-restricted-syntax': ['error',
        {
          selector: 'CallExpression[callee.property.name="catch"] > ArrowFunctionExpression[body.type="BlockStatement"][body.body.length=0]',
          message: 'Empty .catch() handler swallows errors. Add error handling or a // intentional: reason comment.',
        },
        {
          selector: 'MemberExpression[object.object.name="process"][object.property.name="env"]',
          message: 'Use appConfig (common/app-config.ts) instead of process.env. See QR-013.',
        },
      ],
    },
  },
  {
    files: [
      // Centralized config (the one place that SHOULD read process.env):
      'src/common/app-config.ts',
      // Bootstrap files (run before DI, need process.env for startup):
      'src/main.ts',
      'src/worker-main.ts',
      'src/app.module.ts',
      'src/redis.module.ts',
      'src/common/logger.ts',
      // Standalone scripts (not part of app runtime):
      'src/scripts/**/*.ts',
      // Not-yet-migrated services (tracked for future cleanup):
      'src/modules/billing/billing.service.ts',
      'src/modules/billing/stripe-webhook.service.ts',
      'src/modules/integrations/credential-encryption.ts',
      'src/modules/integrations/providers/email.provider.ts',
      'src/modules/auth/guards/jwt.guard.ts',
      'src/health.controller.ts',
    ],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'CallExpression[callee.property.name="catch"] > ArrowFunctionExpression[body.type="BlockStatement"][body.body.length=0]',
        message: 'Empty .catch() handler swallows errors. Add error handling or a // intentional: reason comment.',
      }],
    },
  },
);
```

**Allowlisted file categories:**

| Category | Files | Rationale |
|----------|-------|-----------|
| Centralized config | `app-config.ts` | The single source of truth for env reads |
| Bootstrap | `main.ts`, `worker-main.ts`, `app.module.ts`, `redis.module.ts`, `logger.ts` | Run before DI container, need direct env access for startup |
| Scripts | `src/scripts/**/*.ts` | Standalone CLI scripts, not part of app runtime |
| Not-yet-migrated | `billing.service.ts`, `stripe-webhook.service.ts`, `credential-encryption.ts`, `email.provider.ts`, `jwt.guard.ts`, `health.controller.ts` | Out-of-scope for this PR; to be migrated in future tickets |

As each not-yet-migrated service is consolidated into `appConfig` in future PRs, remove it from this allowlist. The goal is to shrink this list to only bootstrap/infra files.

### Success Criteria

#### Automated Verification:
- [ ] `pnpm turbo lint` passes (no new lint errors from the 3 fixed files)
- [ ] Adding `process.env.FOO` to any non-allowlisted file causes lint failure
- [ ] CI pipeline passes end-to-end

#### Manual Verification:
- [ ] Verify that a new developer adding `process.env.X` in a service file gets a clear lint error pointing to QR-013

---

## Testing Strategy

Tests follow TDD — written in Phase 3 alongside verification of Phase 1 and 2 changes:
- **Unit tests** for `appConfig` properties (all branches: set, missing, test-env fallback)
- **Existing test verification** for `resend-webhook.service.test.ts` (mock updated)
- **Lint verification** as an automated gate in Phase 4

No integration tests needed — this is a pure refactor with no behavioral change (except fixing the URL bug).

## Performance Considerations

None. `appConfig` getters read `process.env` on access (same as before). No caching needed — env vars don't change at runtime.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | N/A — no DB operations added |
| QR-002: All queries must have limits | No | N/A — no queries added |
| QR-003: No raw parseInt | No | N/A — no parsing added |
| QR-004: JSONB typed access | No | N/A — no JSONB |
| QR-005: Rate limit fail closed | No | N/A |
| QR-006: Dedup TTL | No | N/A |
| QR-007: Token format validation | No | N/A |
| QR-008: Public endpoint rate limiting | No | N/A |
| QR-009: Fire-and-forget logging | No | N/A |
| QR-010: Loop/wait timeouts | No | N/A |
| QR-011: DB commit before side-effects | No | N/A |
| QR-012: No hardcoded enum strings | No | N/A |
| **QR-013: Centralized config** | **Yes** | **This PR directly resolves 3 violations and adds lint enforcement** |
| QR-014: No conflated states | No | N/A |
| QR-015: Bulk-load before loop | No | N/A |

## Migration Notes

- No data migration needed
- No env var changes needed in deployment — the same vars are read, just from a central location
- The `NEXT_PUBLIC_APP_URL` env var is no longer read anywhere after this fix. It can be removed from any `.env` files where it exists (but this is not blocking)

## References

- Original issue: GitHub #343
- Quality rule: `docs/context/quality-rules.md` (QR-013)
- Current appConfig: `apps/api/src/common/app-config.ts`
- Similar pattern: `appConfig.frontendUrl` getter with validation (line 1-11)
