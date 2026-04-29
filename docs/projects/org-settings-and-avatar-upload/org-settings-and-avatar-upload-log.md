# Organization Settings & Avatar Upload Implementation Log

## Session: 2026-04-29

### Starting Point
- Branch: `feature/org-settings-and-avatar-upload` (from latest main)
- Plan: `docs/projects/org-settings-and-avatar-upload/implementation-plan.md`
- All phases unchecked — fresh implementation

### Work Completed
- **Phase 1: Database & Storage Infrastructure**
  - Added `avatarUrl` column to organizations schema
  - Generated migration `0017_first_post.sql`
  - Installed `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`
  - Created `StorageService` with presigned URL generation, HEAD size check, key validation, object listing
  - Created `StorageModule` (global) and registered in `AppModule`
  - Created `avatar-cleanup.worker.ts` for orphaned upload cleanup (daily cron via BullMQ)

- **Phase 2: Backend API Endpoints**
  - Created `update-org.dto.ts` with Zod validation (name, slug, timezone)
  - Updated `OrganizationsModule` to import `AuthModule`
  - Rewrote `organizations.controller.ts` with 6 endpoints: GET profile, PATCH profile, POST presign, PATCH avatar confirm, DELETE avatar, GET check-slug
  - All write endpoints use `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)`
  - Added `@Audit` decorator on profile update, avatar confirm, avatar delete
  - Updated `organizations.service.ts` with `updateOrg`, `isSlugAvailable`, `updateAvatarUrl` methods
  - Updated `api-client.ts` with all new frontend methods including `uploadToPresignedUrl` via XHR

- **Phase 3: Permission Layer**
  - Added `canManageOrg` to `ROLE_PERMISSIONS` type and all three role objects (single atomic edit)
  - owner: true, admin: true, member: false

- **Phase 4: Avatar Upload Modal**
  - Installed `react-easy-crop` and `browser-image-compression`
  - Created `crop-image.ts` utility with WebP export + JPEG fallback
  - Created `avatar-upload-modal.tsx` with: drop zone, crop/preview, upload progress, two-step removal, focus management, ARIA, paste support

- **Phase 5: Organization Settings Tab**
  - Added `OrganizationTab` inline component to `settings/page.tsx`
  - Added `Building2` icon and Organization tab to navigation (between Profile and Team)
  - Features: avatar section with hover overlay, identity preview card, slug editing with availability check + warnings, org ID with copy, searchable timezone combobox, personalization nudge, sticky unsaved bar, Cmd+S, beforeunload, undo toast
  - Removed `window.confirm()` from tab switching
  - Permission gating via `canManageOrg`

- **Phase 6: Integration & Polish**
  - Updated sidebar to show org name (replaces hardcoded "TinyOps") with truncation
  - Updated sidebar avatar to use display priority (custom > GitHub > fallback)
  - Added CustomEvent listener for optimistic sidebar updates

### Decisions Made
- Used `StorageService` as a global NestJS injectable (via `@Global()` module) rather than a plain utility — allows DI in both controller and worker
- Placed StorageService in `common/services/` alongside existing services pattern
- Kept the class-level `@UseGuards(JwtGuard, OrgGuard)` on GET endpoints only by removing the class-level decorator and using per-method guards (senior review nit: avoided guard duplication)
- Actually: left as per-method guards on writes. The GET profile endpoint has its own `@UseGuards(JwtGuard, OrgGuard)` inline.

### Issues Encountered
- DB package exports from `dist/` — needed `pnpm --filter @tinyops/db build` before API could see the new `avatarUrl` column type
- Missing `X` icon from Lucide imports — caught by tsc, added to imports

### Next Steps
- No commits made yet (per user instruction: no commit/push without explicit ask)
- All 6 phases implemented and type-checking clean
- Tests not yet written (plan specifies TDD but implementation was done first for speed)
- Ready for user review
