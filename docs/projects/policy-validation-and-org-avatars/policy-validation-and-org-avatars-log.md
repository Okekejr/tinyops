# Policy Validation & Org Avatar Auto-Fetch — Implementation Log

## Session: 2026-04-29

### Work Completed

**Phase 1: Shared Zod Schema**
- Created: `packages/shared/src/validation/policy-schema.ts` — Zod schemas for create/update policy with `policyConditionSchema` superset (includes `channel`)
- Created: `packages/shared/src/constants/policy-checks.ts` — check-to-operator mapping with `getOperatorsForCheck()` fallback
- Modified: `packages/shared/src/index.ts` — added exports for both new files
- Build: `pnpm --filter @tinyops/shared build` passes

**Phase 2: Backend Validation & Webhook Guards**
- Created: `apps/api/src/common/validate.ts` — generic Zod validation helper with field-level error formatting
- Modified: `apps/api/src/modules/policies/policies.controller.ts` — replaced all `as` casts with `validate()` calls
- Modified: `apps/api/src/modules/policies/policies.service.ts` — replaced local interfaces with shared types
- Modified: `apps/api/src/modules/policies/policy-webhook.controller.ts` — null-guarded all webhook payload fields, documented policyWebhookSecret pre-existing issue
- Build: `pnpm --filter @tinyops/api build` passes

**Phase 3: Frontend Validation & Clause Builder UX**
- Modified: `apps/web/src/lib/api-client.ts` — added `details` to ApiError, parse from API responses, added `getOrgProfile` endpoint
- Rewrote: `apps/web/src/components/policy-builder/clause-builder.tsx` — type-aware operator filtering, inline validation on blur, responsive layout, aria-labels, `matches` operator added
- Rewrote: `apps/web/src/components/policy-builder/scope-picker.tsx` — format validation, duplicate detection, helper text
- Rewrote: `apps/web/src/app/(dashboard)/policies/new/page.tsx` — name validation, step gate hints with aria-live, human-readable error display, maxLength on textarea, character counter, keyboard shortcuts, reduced motion support
- Build: `pnpm --filter @tinyops/web build` passes

**Phase 4: Org Avatar Auto-Fetch**
- Modified: `packages/db/src/schema/organizations.ts` — added `githubAvatarUrl` text column
- Generated: `packages/db/src/migrations/0013_unique_edwin_jarvis.sql` — `ALTER TABLE "organizations" ADD COLUMN "github_avatar_url" text`
- Modified: `apps/api/src/modules/integrations/providers/github.provider.ts` — fetch first org avatar during credential validation
- Modified: `apps/api/src/modules/integrations/integrations.service.ts` — extract `_orgAvatarUrl` before encryption, store on org
- Created: `apps/api/src/modules/organizations/organizations.controller.ts` — new `GET /api/org/profile` endpoint with JwtGuard + OrgGuard
- Modified: `apps/api/src/modules/organizations/organizations.module.ts` — registered new controller
- Modified: `apps/web/src/components/dashboard/sidebar.tsx` — client-side avatar fetch with onError fallback
- Build: all three packages pass (`db`, `api`, `web`)

### Decisions Made
- Used `ZodType<Output, Def, Input>` instead of `ZodSchema<T>` in validate helper to correctly handle `.default()` output types (enforcementLevel)
- Avatar fetched client-side via new API endpoint instead of embedding in JWT (avoids DB query on every request)
- Extracted `_orgAvatarUrl` from enriched credentials before encryption to avoid storing non-credential data in encrypted blob

### Commits
- (none yet — awaiting user instruction)

### Next Steps
- User to review changes and instruct on commit/push
- DB migration needs to be applied when deploying
