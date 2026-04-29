## AI Context Summary

- **Purpose**: Add an Organization settings tab to the settings page and implement avatar upload with crop/preview
- **Use When**: Implementing issues #155 (org settings tab) and #148 (avatar upload with crop/preview)
- **Key Components**: Organization settings tab, avatar upload modal, crop/preview UI, file upload infrastructure, org profile API endpoints
- **Critical Dependencies**: File storage provider (Cloudflare R2 or S3) with CORS configured, react-easy-crop library, browser-image-compression, new database column for custom avatar, AuthModule import for guards
- **Common Patterns**: ProfileTab form pattern (dirty state, Cmd+S, undo toast), modal pattern (Framer Motion spring with focus trap), permission gating (canManageOrg), API client request wrapper, RoleFreshnessGuard on all write endpoints
- **Related Files**: `apps/web/src/app/(dashboard)/settings/page.tsx`, `packages/db/src/schema/organizations.ts`, `apps/api/src/modules/organizations/`, `apps/web/src/components/dashboard/sidebar.tsx`, `apps/web/src/lib/api-client.ts`

# Organization Settings Tab & Avatar Upload Implementation Plan

**Issues**: [#155](https://github.com/Okekejr/tinyops/issues/155) — Organization settings tab | [#148](https://github.com/Okekejr/tinyops/issues/148) — Avatar upload with crop/preview
**Branch**: `feature/org-settings-and-avatar-upload`

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 2, 4, and 6

## Overview

TinyOps currently has no way for users to manage their organization identity. The org name is auto-generated as `{email}@workspace-{random}` during signup (`apps/web/src/lib/auth.ts:53-54`), and the only avatar is auto-fetched from GitHub (`sidebar.tsx:109-113`). There is no update endpoint — the Organizations controller only exposes `GET /api/org/profile` (`organizations.controller.ts:11`).

This plan implements:
1. A full Organization tab in the settings page with name, slug, timezone, and org ID management
2. A custom avatar upload with drag-and-drop, crop/preview, and multi-size previews
3. The file upload infrastructure (presigned URLs with server-side size verification) needed to support avatar storage
4. Permission gating so only owners/admins can edit org settings
5. Full accessibility (focus trap, keyboard crop, ARIA, reduced motion) and premium UX (no `window.confirm()` anywhere)

## Current State Analysis

### What Exists
- **Organization schema** (`packages/db/src/schema/organizations.ts:4-23`): `name`, `slug`, `timezone`, `githubAvatarUrl`, plus billing/payment fields
- **Org members schema** (`organizations.ts:25-41`): `role` column with `owner | admin | member` values
- **GET endpoint** (`organizations.controller.ts:11-22`): Returns `id`, `name`, `slug`, `plan`, `githubAvatarUrl`
- **Service methods** (`organizations.service.ts:16-43`): `findById`, `findWithOwner`, `getMemberCount`
- **Sidebar avatar** (`sidebar.tsx:108-113`): Fetches `githubAvatarUrl` via `apiClient.getOrgProfile()`, falls back to Zap icon
- **Settings page** (`settings/page.tsx:36-42`): 5 tabs (Profile, Team, Billing, API, Danger Zone), inline components, settings tab nav is `w-48` (192px) — not the 240px dashboard sidebar
- **Role permissions** (`packages/shared/src/constants/permissions.ts`): `canManageMembers` for owner/admin — no `canManageOrg` yet
- **inputClass constant** (`settings/page.tsx:44-45`): Shared input styling
- **ProfileTab patterns**: Dirty state tracking, Cmd+S shortcut, beforeunload, undo toast, skeleton loading, error retry
- **Guard chain convention**: All write-protected controllers use `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)` — the `RoleFreshnessGuard` re-fetches the user's role from the DB to prevent stale JWT privilege escalation
- **Auth is header-based** (`Authorization: Bearer` header, not cookies) — CSRF is not a concern for API endpoints

### What's Missing
- No `PATCH` endpoint for updating org profile
- No `avatarUrl` column for custom uploads (only `githubAvatarUrl` for auto-fetched)
- No file upload infrastructure anywhere in the codebase (no S3, R2, multer, or upload endpoints)
- No Organization tab in settings
- No `canManageOrg` permission in the shared permissions constant
- No slug availability check endpoint
- No avatar upload modal or crop UI
- `OrganizationsModule` does not import `AuthModule` (needed for guard DI resolution)

### Key Discoveries
- All tab components are defined inline in `settings/page.tsx` (lines 73-838) — the Organization tab will follow this pattern
- The `getOrgProfile` API client method (`api-client.ts:49`) only types `githubAvatarUrl` — needs expansion
- The sidebar shows "TinyOps" hardcoded (`sidebar.tsx:136`) rather than the org name — Phase 6 updates this
- Tab switching uses local state, not URL params (`settings/page.tsx:842-849`)
- The `RolesGuard` (`auth/guards/roles.guard.ts`) reads from `@Roles()` decorator metadata — works for new endpoints
- `organizations.module.ts` exports `OrganizationsService` but does NOT import `AuthModule` — must add this
- `apiClient.request()` always sets `Content-Type: application/json` (`api-client.ts:23-25`) — avatar upload needs a separate XHR path
- S3/R2 presigned PUT URLs do NOT enforce content-length limits — server-side size verification must happen in the confirm step via HEAD request

## What We're NOT Doing

- **Org name prompt in onboarding** — Valuable but separate concern (different flow, different files). Track as follow-up issue. Phase 5 adds an in-tab nudge for auto-generated names instead.
- **Mobile responsive settings layout** — The `w-48` tab nav is a pre-existing issue across all settings tabs.
- **SSO/SAML configuration** — Enterprise feature, not needed for initial org settings.
- **Multi-org switching** — Users belong to one org. No org switcher needed.
- **Animated GIF avatar support** — Accept GIFs but display as static (crop produces a static frame). Not worth the complexity.
- **Tab state in URL** — Consistent with current behavior. Could add `?tab=organization` in a follow-up.
- **Content moderation for avatars** — Acceptable for v1 (B2B context, org admins are responsible).

## Review Findings Addressed

### From Business Review
| # | Finding | How Addressed |
|---|---------|---------------|
| 1 | No file upload infrastructure exists | Phase 1 stands up presigned URL upload pipeline with R2/S3 + CORS config |
| 2 | Empty tab syndrome — only 2 fields | Tab includes: avatar, name, slug (with prefix + availability check), org ID (with help text + copy), timezone (searchable combobox + auto-detect), created date, identity preview card, and personalization nudge |
| 3 | GitHub avatar auto-fetch already works | Custom avatar takes priority; "Reset to GitHub avatar" option shows what you're reverting to |

### From UX Review
| # | Finding | How Addressed |
|---|---------|---------------|
| 1 | 64px rounded-xl avatar with hover overlay | Phase 5: avatar section with camera icon overlay, text link secondary affordance, keyboard-accessible `tabIndex={0}` |
| 2 | Org identity preview card | Phase 5: live preview with ring pulse on update, `aria-live="polite"`, included in skeleton loading |
| 3 | react-easy-crop with zoom slider + multi-size preview | Phase 4: crop modal with 1:1 aspect, rounded-xl CSS mask matching display, zoom, 64px + 28px previews, keyboard crop controls |
| 4 | Slug editing with prefix label + availability check | Phase 2: `GET /api/org/check-slug` endpoint with rate limit; Phase 5: 500ms debounce, min 3 chars, AbortController |
| 5 | Avatar upload separate from form save | Phase 4-5: avatar saved immediately on crop confirm, form has its own save |
| 6 | Permission gating (read-only for non-admins) | Phase 3: `@Roles('owner', 'admin')` on PATCH with `RoleFreshnessGuard`, disabled inputs on frontend for members |
| 7 | No `window.confirm()` anywhere | Phase 4: inline two-step confirmation for avatar removal; Phase 5: persistent inline warning + intercept save for slug change; sticky unsaved-changes bar for tab switching |
| 8 | Focus management in modal | Phase 4: focus trap, focus-on-open, focus-return-on-close, Escape key state-aware, `aria-live` announcements |
| 9 | Timezone search/auto-detect | Phase 5: searchable combobox grouped by region with UTC offsets, auto-detect via `Intl.DateTimeFormat()` |
| 10 | Optimistic sidebar update | Phase 6: CustomEvent carries data in `detail`, sidebar reads immediately without refetch |
| 11 | Slug auto-suggestion from name | Phase 5: when name changes and slug hasn't been manually edited, auto-suggest slug |
| 12 | Clipboard paste support | Phase 4: `onPaste` handler on drop zone accepts image from clipboard |

### From Consumer Review
| # | Finding | How Addressed |
|---|---------|---------------|
| 1 | No update endpoint for org | Phase 2: `PATCH /api/org/profile` with Zod validation |
| 2 | No file upload infrastructure | Phase 1: presigned URL upload to R2/S3 with CORS and lifecycle cleanup |
| 3 | File size/format validation | Phase 4: client-side 2MB + image/* check; Phase 2: server-side HEAD request in confirm step to verify size ≤ 2MB |
| 4 | Slug change warning | Phase 5: persistent inline warning listing affected URLs (commit statuses, API refs, bookmarks), save button text changes to "Save & Update URL", intercept before sending |
| 5 | No drag-and-drop | Phase 4: drop zone supports click, drag-drop, and clipboard paste |
| 6 | Upload progress indicator | Phase 4: progress bar during upload to storage |
| 7 | Error recovery for upload failure | Phase 4: inline error in modal, file stays selected, retry button; auto-retry confirm step up to 2 times |
| 8 | No member visibility of org settings | Phase 5: read-only view for members, "Only admins can edit" note, avatar shows no hover overlay for members |
| 9 | Org ID copy button + help text | Phase 5: org ID field with CopyButton + "Your unique organization identifier. Use when contacting support or integrating with the TinyOps API." |
| 10 | "Pulled from GitHub" indicator | Phase 5: tooltip on avatar when using GitHub-sourced image |
| 11 | 409 slug conflict recovery | Phase 6: on 409, only reject slug field (re-show as "taken"), keep other field values intact, focus slug input |
| 12 | Personalization nudge | Phase 5: callout when org name matches auto-generated pattern |
| 13 | Storage not configured | Phase 4: if presign returns 500, show "Avatar uploads are not available yet. Contact your admin." |
| 14 | Long org name truncation | Phase 5: `truncate` CSS class on preview card and sidebar, tested with 100-char names |

### From Senior Review
| # | Finding | How Addressed |
|---|---------|---------------|
| 1 | Missing `RoleFreshnessGuard` in guard chain | Phase 2: all write endpoints use `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)` |
| 2 | `ROLE_PERMISSIONS` type-level breaking change | Phase 3: single atomic commit updating type + all three role objects simultaneously |
| 3 | Upload confirm endpoint split across phases | Phase 2 now includes all backend endpoints including `PATCH /api/org/avatar` confirm |
| 4 | Orphaned upload cleanup | Phase 1: R2/S3 lifecycle rule on `avatars/` prefix to delete objects older than 24h not referenced in DB |
| 5 | `OrganizationsModule` needs `AuthModule` import | Phase 2: explicitly import `AuthModule` in `OrganizationsModule` |
| 6 | No CORS configuration for storage bucket | Phase 1: CORS policy allowing PUT from app origins with required headers |
| 7 | Presigned URL size enforcement unreliable | Phase 2: confirm endpoint does HEAD request to verify object size ≤ 2MB before persisting URL |
| 8 | No audit log events | Phase 2: emit audit events for org profile changes and avatar changes |
| 9 | Sidebar scope inconsistency | Removed from "What We're NOT Doing" — Phase 6 explicitly includes sidebar org name update |

### From Validation Review
| # | Finding | How Addressed |
|---|---------|---------------|
| 1 | Avatar key validation too permissive | Phase 2: strict regex `^avatars/[a-f0-9-]+/\d+\.webp$` instead of prefix check |
| 2 | `GET /check-slug` lacks rate limiting | Phase 2: per-user rate limit (10 req/min) on check-slug endpoint |
| 3 | Slug change affects commit status contexts | Phase 5: warning lists commit status impact explicitly |
| 4 | `canManageBilling` vs `canManageOrg` boundary | Phase 3: slug changes allowed for admins (explicit product decision documented) |
| 5 | WebP export fallback mechanism | Phase 4: try `canvas.toBlob('image/webp')`, check blob type, fall back to JPEG if not WebP |
| 6 | `updatedAt` on avatar confirm | Phase 2: confirm endpoint updates `updatedAt` alongside `avatarUrl` |
| 7 | CSRF consideration | Current State Analysis documents header-based auth mitigating CSRF |

## Implementation Approach

**6 phases**, each independently testable (Phase 4 depends on Phase 2 for the confirm endpoint):

1. **Database & Storage Infrastructure** — New column, migration, storage config, CORS, lifecycle rules
2. **Backend API Endpoints** — All endpoints including confirm, guards with `RoleFreshnessGuard`, `AuthModule` import, audit logging, rate limiting
3. **Permission Layer** — `canManageOrg` permission (single atomic commit)
4. **Avatar Upload Modal** — Crop UI, drag-drop, paste, preview, upload flow, full accessibility
5. **Organization Settings Tab** — Full tab UI with all sections, no `window.confirm()`, searchable timezone
6. **Integration & Polish** — Optimistic sidebar updates, edge cases, slug conflict recovery

---

## Phase 1: Database & Storage Infrastructure

### Overview
Add an `avatarUrl` column for custom uploads (separate from `githubAvatarUrl`), generate the migration, set up the presigned URL utility for file storage, configure CORS on the storage bucket, and add a lifecycle rule for orphaned upload cleanup.

### Implementation

#### 1. Schema Change
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add `avatarUrl` column after `githubAvatarUrl`

```typescript
// After line 20 (githubAvatarUrl)
avatarUrl: text('avatar_url'),
```

This keeps `githubAvatarUrl` as the auto-fetched fallback. Display priority: `avatarUrl` > `githubAvatarUrl` > fallback icon.

#### 2. Generate & Apply Migration
```bash
cd packages/db && pnpm drizzle-kit generate
# Review the generated SQL file in src/migrations/
# Then apply:
DATABASE_URL=<from apps/api/.env.local> pnpm --filter @tinyops/db db:migrate
```

Expected migration SQL:
```sql
ALTER TABLE "organizations" ADD COLUMN "avatar_url" text;
```

#### 3. Storage Utility
**File**: `apps/api/src/lib/storage.ts` (new file)
**Purpose**: Presigned URL generation for avatar uploads

```typescript
// Supports both Cloudflare R2 and AWS S3 via the S3-compatible API
// Uses @aws-sdk/client-s3 and @aws-sdk/s3-request-presigner
//
// Environment variables:
//   STORAGE_ENDPOINT    — R2/S3 endpoint URL
//   STORAGE_BUCKET      — bucket name
//   STORAGE_ACCESS_KEY  — access key ID
//   STORAGE_SECRET_KEY  — secret access key
//   STORAGE_PUBLIC_URL  — public CDN URL prefix for reading objects
//
// Exports:
//   generateUploadUrl(key: string, contentType: string): Promise<string>
//   getObjectSize(key: string): Promise<number>  — HEAD request to check uploaded object size
//   deleteObject(key: string): Promise<void>
//   getPublicUrl(key: string): string
//   validateAvatarKey(key: string, orgId: string): boolean — strict regex validation
```

Key design decisions:
- Use `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (works with both R2 and S3)
- Presigned PUT URL expires in 5 minutes
- Avatar key format: `avatars/{orgId}/{timestamp}.webp` — validated by strict regex `^avatars/[a-f0-9-]+/\d+\.webp$`
- **Size enforcement is NOT done via presigned URL** — S3 PUT presigning does not support content-length conditions. Size is verified server-side in the confirm endpoint via `HeadObjectCommand`.
- Public URL served via `STORAGE_PUBLIC_URL/{key}` (R2 public bucket or CloudFront)
- `getObjectSize()` uses `HeadObjectCommand` to return `ContentLength` — used by confirm endpoint to reject uploads > 2MB

#### 4. CORS Configuration for Storage Bucket
The client-side XMLHttpRequest upload to presigned URLs requires CORS. Add to the R2/S3 bucket:

```json
{
  "CORSRules": [
    {
      "AllowedOrigins": ["https://app.tinyops.dev", "http://localhost:3000"],
      "AllowedMethods": ["PUT"],
      "AllowedHeaders": ["Content-Type"],
      "MaxAgeSeconds": 3600
    }
  ]
}
```

Document in environment setup: "The storage bucket MUST have CORS configured to allow PUT from the app's origin. Without this, avatar uploads will fail with a CORS error."

#### 5. Lifecycle Rule for Orphaned Uploads
Configure on the storage bucket:
- **Prefix**: `avatars/`
- **Rule**: Delete objects older than 24 hours that are not referenced in the database
- **Implementation**: Either (a) R2/S3 lifecycle rule with 24h TTL on the prefix (simplest — deletes ALL objects older than 24h, so confirmed avatars must be re-referenced within 24h, which is too aggressive) OR (b) a lightweight cron job that runs daily, lists objects in `avatars/`, checks each against `organizations.avatar_url`, and deletes unreferenced ones.

**Chosen approach**: Use a NestJS cron job (BullMQ already in the stack) that runs daily:
```typescript
// apps/api/src/jobs/cleanup-orphaned-avatars.ts
// 1. List all objects in avatars/ prefix
// 2. Query all organizations.avatarUrl values
// 3. Delete objects whose public URL is not in the DB result set
// 4. Log count of deleted objects
```

#### 6. Install Dependencies
```bash
pnpm --filter @tinyops/api add @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
```

### Tests (TDD)

#### Unit Tests
- `storage.test.ts`: Mock S3Client, verify `generateUploadUrl` produces valid presigned URL with correct key pattern, content-type, and expiry
- `storage.test.ts`: Verify `deleteObject` calls `DeleteObjectCommand` with correct bucket/key
- `storage.test.ts`: Verify `getPublicUrl` returns `STORAGE_PUBLIC_URL/key`
- `storage.test.ts`: Verify `getObjectSize` calls `HeadObjectCommand` and returns `ContentLength`
- `storage.test.ts`: Verify `validateAvatarKey` accepts valid keys and rejects path traversal (`../`), wrong prefixes, wrong extensions
- `cleanup-orphaned-avatars.test.ts`: Verify orphaned objects are deleted and referenced objects are kept

### Success Criteria

#### Automated Verification
- [ ] `pnpm drizzle-kit generate` produces a clean migration with `avatar_url` column
- [ ] Migration applies without errors
- [ ] `pnpm tsc --noEmit` passes in `apps/api` with new storage module
- [ ] Storage utility unit tests pass (including key validation and size check)
- [ ] Cleanup job unit tests pass

#### Manual Verification
- [ ] Verify `avatar_url` column exists in the database via SQL query
- [ ] Verify storage utility connects to R2/S3 endpoint (requires env vars configured)
- [ ] Verify CORS is configured on the bucket (test PUT from browser console)

---

## Phase 2: Backend API Endpoints

### Overview
Add ALL backend endpoints: PATCH profile, avatar presign, avatar confirm, avatar delete, and slug check. All write endpoints use the full guard chain including `RoleFreshnessGuard`. Import `AuthModule` in `OrganizationsModule`. Add audit logging for org changes. Add rate limiting on slug check.

### Implementation

#### 1. Organization Update DTO
**File**: `apps/api/src/modules/organizations/dto/update-org.dto.ts` (new file)

```typescript
// Zod schema for validation:
// - name: string, 2-100 chars, trimmed
// - slug: string, 3-60 chars, lowercase alphanumeric + hyphens, no leading/trailing hyphens
//   Regex: /^[a-z0-9][a-z0-9-]*[a-z0-9]$/
// - timezone: string, must be valid IANA timezone (validate against Intl.supportedValuesOf('timeZone'))
// All fields optional (partial update)
```

#### 2. Organizations Module — Import AuthModule
**File**: `apps/api/src/modules/organizations/organizations.module.ts`
**Changes**: Import `AuthModule` for guard DI resolution (same pattern as `TeamModule`)

```typescript
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsService } from './organizations.service';
import { OrganizationsController } from './organizations.controller';

@Module({
  imports: [AuthModule],
  controllers: [OrganizationsController],
  providers: [OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
```

#### 3. Organizations Controller — All Endpoints
**File**: `apps/api/src/modules/organizations/organizations.controller.ts`
**Changes**: Add 5 new endpoints. All write endpoints use the full guard chain.

```typescript
import { RoleFreshnessGuard } from '../auth/guards/role-freshness.guard';

@Controller('api/org')
@UseGuards(JwtGuard, OrgGuard)
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Get('profile')
  async getProfile(@Req() req: AuthenticatedRequest) {
    const org = await this.organizationsService.findById(req.user.orgId);
    if (!org) return {};
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan,
      timezone: org.timezone,
      githubAvatarUrl: org.githubAvatarUrl,
      avatarUrl: org.avatarUrl,
      createdAt: org.createdAt,
    };
  }

  @Patch('profile')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async updateProfile(@Req() req: AuthenticatedRequest, @Body() body: UpdateOrgDto) {
    // 1. Validate body with Zod
    // 2. Call service.updateOrg(req.user.orgId, validated)
    // 3. Emit audit event: 'org.profile_updated' with before/after values
    // 4. Return updated org profile
  }

  @Post('avatar/presign')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async getAvatarUploadUrl(@Req() req: AuthenticatedRequest, @Body() body: { contentType: string }) {
    // 1. Validate contentType is image/png, image/jpeg, or image/webp
    // 2. Generate key: `avatars/${req.user.orgId}/${Date.now()}.webp`
    // 3. Generate presigned PUT URL via storage utility
    // 4. Return { uploadUrl, key, publicUrl: getPublicUrl(key) }
  }

  @Patch('avatar')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async confirmAvatar(@Req() req: AuthenticatedRequest, @Body() body: { key: string }) {
    // 1. Validate key with strict regex: /^avatars\/[a-f0-9-]+\/\d+\.webp$/
    // 2. Verify key contains the user's orgId: key must start with `avatars/${req.user.orgId}/`
    // 3. HEAD request to verify object exists in storage
    // 4. HEAD request to verify object size ≤ 2MB (2_097_152 bytes) — reject with 413 if too large
    // 5. Get current org's avatarUrl; if it exists, delete old object from storage
    // 6. Set avatarUrl = getPublicUrl(key), updatedAt = new Date()
    // 7. Emit audit event: 'org.avatar_updated'
    // 8. Return { avatarUrl }
  }

  @Delete('avatar')
  @UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
  @Roles('owner', 'admin')
  async deleteAvatar(@Req() req: AuthenticatedRequest) {
    // 1. Get current org's avatarUrl
    // 2. If avatarUrl exists, extract key and delete from storage
    // 3. Set avatarUrl to null, updatedAt = new Date()
    // 4. Emit audit event: 'org.avatar_removed'
    // 5. Return { success: true }
  }

  @Get('check-slug')
  @UseGuards(JwtGuard, OrgGuard)
  @Throttle({ default: { limit: 10, ttl: 60000 } })  // 10 req/min per user
  async checkSlug(@Req() req: AuthenticatedRequest, @Query('slug') slug: string) {
    // 1. Validate slug format (same regex as DTO)
    // 2. Check if slug is taken by another org (not current org)
    // 3. Return { available: boolean }
  }
}
```

**Note on `@Throttle`**: If `express-rate-limit` is already configured globally, use its per-route override. Otherwise, use `@nestjs/throttler` module (already compatible with NestJS 10).

#### 4. Organizations Service — New Methods
**File**: `apps/api/src/modules/organizations/organizations.service.ts`
**Changes**: Add update, slug check, and avatar management methods

```typescript
async updateOrg(orgId: string, data: { name?: string; slug?: string; timezone?: string }) {
  // 1. If slug is changing, check uniqueness: SELECT id FROM organizations WHERE slug = :slug AND id != :orgId
  // 2. If slug is taken, throw HttpException(409, 'This slug is already in use')
  // 3. Update org with new values + updatedAt = new Date()
  // 4. Return updated org
}

async isSlugAvailable(slug: string, excludeOrgId: string): Promise<boolean> {
  // SELECT count from organizations WHERE slug = slug AND id != excludeOrgId
}

async updateAvatarUrl(orgId: string, avatarUrl: string | null) {
  // UPDATE organizations SET avatar_url = avatarUrl, updated_at = new Date() WHERE id = orgId
}

async getAvatarKey(orgId: string): Promise<string | null> {
  // Get current avatarUrl, extract storage key from it (strip STORAGE_PUBLIC_URL prefix)
  // Returns null if no custom avatar
}
```

#### 5. API Client — New Methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Expand `getOrgProfile` return type and add new methods

```typescript
getOrgProfile: () => request<{
  id: string;
  name: string;
  slug: string;
  plan: string;
  timezone: string;
  githubAvatarUrl: string | null;
  avatarUrl: string | null;
  createdAt: string;
}>('/api/org/profile'),

updateOrgProfile: (data: { name?: string; slug?: string; timezone?: string }) =>
  request<{ id: string; name: string; slug: string; timezone: string }>('/api/org/profile', {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),

getAvatarUploadUrl: (contentType: string) =>
  request<{ uploadUrl: string; key: string; publicUrl: string }>('/api/org/avatar/presign', {
    method: 'POST',
    body: JSON.stringify({ contentType }),
  }),

confirmAvatarUpload: (key: string) =>
  request<{ avatarUrl: string }>('/api/org/avatar', {
    method: 'PATCH',
    body: JSON.stringify({ key }),
  }),

deleteOrgAvatar: () =>
  request<{ success: boolean }>('/api/org/avatar', { method: 'DELETE' }),

checkOrgSlug: (slug: string) =>
  request<{ available: boolean }>(`/api/org/check-slug?slug=${encodeURIComponent(slug)}`),
```

Also add a raw upload method that bypasses the JSON content-type header:

```typescript
uploadToPresignedUrl: (url: string, blob: Blob, contentType: string, onProgress?: (pct: number) => void): Promise<void> => {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
    }
    xhr.onload = () => { xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed: ${xhr.status}`)); };
    xhr.onerror = () => reject(new Error('Upload failed: network error'));
    xhr.send(blob);
    // Return abort function via a property on the promise if needed
  });
}
```

### Tests (TDD)

#### Unit Tests
- `organizations.service.test.ts`: `updateOrg` — validates name/slug constraints, throws 409 on duplicate slug, updates `updatedAt`
- `organizations.service.test.ts`: `isSlugAvailable` — returns true/false, excludes current org
- `organizations.service.test.ts`: `updateAvatarUrl` — sets `avatar_url` and `updated_at`
- `organizations.controller.test.ts`: `PATCH /profile` — validates body, returns 403 for members, 200 for admin/owner, emits audit event
- `organizations.controller.test.ts`: `GET /check-slug` — returns availability status, rate limited
- `organizations.controller.test.ts`: `POST /avatar/presign` — validates content type, returns presigned URL
- `organizations.controller.test.ts`: `PATCH /avatar` — validates key regex, rejects path traversal, verifies size via HEAD, returns 413 for oversized, updates `updatedAt`
- `organizations.controller.test.ts`: `DELETE /avatar` — clears avatarUrl, deletes from storage, emits audit event

#### Integration Tests
- `PATCH /api/org/profile` with valid JWT returns updated org
- `PATCH /api/org/profile` with member JWT returns 403
- `PATCH /api/org/profile` with stale admin JWT (user now member) returns 403 via `RoleFreshnessGuard`
- `GET /api/org/check-slug?slug=taken-slug` returns `{ available: false }`
- `GET /api/org/check-slug?slug=fresh-slug` returns `{ available: true }`
- `PATCH /api/org/avatar` with key containing `../` returns 400
- `PATCH /api/org/avatar` with key for wrong orgId returns 403

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes in `apps/api`
- [ ] All unit and integration tests pass
- [ ] `pnpm lint` passes

#### Manual Verification
- [ ] `curl -X PATCH /api/org/profile -d '{"name":"Test Org"}' -H 'Authorization: Bearer <token>'` returns updated org
- [ ] `curl -X GET /api/org/check-slug?slug=test-org -H 'Authorization: Bearer <token>'` returns availability
- [ ] Member-role token gets 403 on PATCH endpoints
- [ ] Audit events appear in audit log after org profile changes

---

## Phase 3: Permission Layer

### Overview
Add `canManageOrg` to the shared permissions constant and wire it into the frontend `usePermissions` hook. **This must be a single atomic commit** — adding the field to the type and all three role objects simultaneously to avoid TypeScript compilation errors across packages.

### Implementation

#### 1. Shared Permissions (SINGLE ATOMIC CHANGE)
**File**: `packages/shared/src/constants/permissions.ts`
**Changes**: Add `canManageOrg` to type definition AND all three role objects in the same edit

```typescript
// Type definition — add canManageOrg: boolean
export const ROLE_PERMISSIONS: Record<OrgRole, {
  // ... existing fields ...
  canManageOrg: boolean;
}> = {
  owner: {
    // ... existing ...
    canManageOrg: true,
  },
  admin: {
    // ... existing ...
    canManageOrg: true,
  },
  member: {
    // ... existing ...
    canManageOrg: false,
  },
};
```

**Product decision**: Admins CAN manage org settings including slug changes. This is consistent with `canManageMembers` being true for admins. Slug changes affect commit statuses and external references, but admins are trusted team members. If this needs to be owner-only later, it's a one-line change.

#### 2. Frontend Hook
**File**: `apps/web/src/hooks/use-permissions.ts`
**Changes**: The hook already spreads all permissions, so `canManageOrg` will be available automatically once the shared constant is updated. No code changes needed — just verify it works.

### Tests (TDD)

#### Unit Tests
- Verify `ROLE_PERMISSIONS.owner.canManageOrg === true`
- Verify `ROLE_PERMISSIONS.admin.canManageOrg === true`
- Verify `ROLE_PERMISSIONS.member.canManageOrg === false`

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes across ALL packages (web, api, shared) — verifies atomic change
- [ ] Permission tests pass

#### Manual Verification
- [ ] N/A — verified through UI in Phase 5

---

## Phase 4: Avatar Upload Modal

### Overview
Build the avatar upload modal with drag-and-drop file selection, clipboard paste support, client-side validation, crop UI with zoom and keyboard controls, multi-size preview with rounded-xl mask, upload to presigned URL with progress tracking, full focus management and accessibility, and WebP export with JPEG fallback.

### Implementation

#### 1. Install Frontend Dependencies
```bash
pnpm --filter @tinyops/web add react-easy-crop browser-image-compression
```

#### 2. Crop Utility
**File**: `apps/web/src/lib/crop-image.ts` (new file)
**Purpose**: Take crop area coordinates from react-easy-crop and produce a cropped Blob via canvas

```typescript
// getCroppedImg(imageSrc: string, pixelCrop: Area): Promise<Blob>
//
// 1. Load image into an HTMLImageElement
// 2. Create a canvas at the crop dimensions (min 256x256 for quality at 64px @2x on retina)
// 3. Draw the cropped region
// 4. Export as WebP blob:
//    a. Try canvas.toBlob('image/webp', 0.9)
//    b. Check if resulting blob.type === 'image/webp'
//    c. If not (Safari < 16), fall back to canvas.toBlob('image/jpeg', 0.9)
//    d. If blob is null (should not happen), throw with user-friendly message
// 5. Return the blob
```

#### 3. Avatar Upload Modal Component
**File**: `apps/web/src/components/settings/avatar-upload-modal.tsx` (new file)

**Props:**
```typescript
interface AvatarUploadModalProps {
  open: boolean;
  onClose: () => void;
  currentAvatarUrl: string | null;
  currentGithubAvatarUrl: string | null;
  onAvatarChange: (newAvatarUrl: string | null) => void;
}
```

**Accessibility (applied to all states):**
- `role="dialog"`, `aria-modal="true"`, `aria-label="Upload organization avatar"`
- Focus trap: on open, focus the first interactive element (drop zone or file input). Tab cycles within modal only.
- Focus return: on close, return focus to the trigger button (passed via ref)
- Escape key behavior: if in **crop state** → go back to drop zone (not close modal). If in **drop zone state** → close modal. If in **uploading state** → do nothing (must cancel or wait).
- State transitions announce via `aria-live="polite"` region: "Image selected, crop to adjust", "Uploading avatar", "Avatar uploaded successfully"
- `useReducedMotion()` respected for all animations

**Three states:**

**State A — Drop zone (initial):**
- Drag-and-drop zone with click-to-browse AND clipboard paste (`onPaste` handler that reads `event.clipboardData.items` for image types)
- Accept `image/png, image/jpeg, image/webp`
- Client-side validation: max 2MB, image MIME types only
- File error shown inline (`text-2xs text-danger role="alert"`)
- If `currentAvatarUrl` exists, show current avatar thumbnail (28px) as context with "Replace current avatar" label, plus two-step inline removal (see below)
- If presign endpoint returns error (storage not configured), show: "Avatar uploads are not available yet. Contact your admin." instead of generic error

**State B — Crop/preview (after file selected):**
- `react-easy-crop` with `aspect={1}`, `cropShape="rect"`
- **CSS mask matching display shape**: Apply `rounded-xl` CSS mask overlay on the crop area so users see the actual corner rounding that will appear in the app. The dark overlay outside the crop uses the same `rounded-xl` inset.
- Zoom slider (1x to 3x, step 0.1) with ZoomOut/ZoomIn icons, `aria-label="Zoom level"`, `aria-valuetext={zoom + 'x zoom'}`
- **Keyboard crop controls**: Arrow keys to nudge crop position (1px per press, 10px with Shift), +/- keys to adjust zoom. Crop area has `tabIndex={0}`, `aria-label="Crop area — use arrow keys to reposition, plus and minus to zoom"`.
- Preview panel: cropped result at 64px (rounded-xl) and 28px (rounded-lg) — updates in real-time as crop changes
- "Choose different" ghost button + "Save avatar" primary button
- Canvas crop produces WebP blob at min 256x256 (with JPEG fallback as described above)

**State C — Uploading:**
- Progress bar overlay on the crop area (not a spinner — a real progress bar fed by XHR `upload.onprogress`)
- "Uploading... {pct}%" text
- Cancel button (aborts XMLHttpRequest, returns to crop state with file intact)

**Upload flow:**
1. User clicks "Save avatar"
2. Call `apiClient.getAvatarUploadUrl('image/webp')` → get presigned URL + key + publicUrl
   - If this fails (e.g., storage not configured, 500), show: "Avatar uploads are not available yet. Contact your admin."
3. Upload cropped blob to presigned URL via `apiClient.uploadToPresignedUrl()` with progress callback
4. On upload success: call `apiClient.confirmAvatarUpload(key)` to persist URL in DB
   - **If confirm fails**: auto-retry up to 2 times with 1s delay
   - **If all retries fail**: show "Your image was uploaded but we couldn't save it. Try again." with a retry button that only re-sends the confirm (not re-uploads)
5. On confirm success: call `onAvatarChange(publicUrl)`, close modal, show toast "Avatar updated"

**Remove avatar flow (inline two-step confirmation, NO `window.confirm()`):**
1. Show "Remove current avatar" link (`text-2xs text-danger`)
2. On first click: replace with "Confirm removal?" danger button + "Cancel" ghost button, auto-revert after 3s if no action
3. On confirm: call `apiClient.deleteOrgAvatar()`
4. If `currentGithubAvatarUrl` exists, show the GitHub avatar thumbnail next to confirm: "Will revert to your GitHub avatar"
5. `onAvatarChange(null)` — falls back to GitHub avatar or icon
6. Toast: "Custom avatar removed"

**Modal animation (Framer Motion AnimatePresence):**
```typescript
// Backdrop: fixed inset-0 z-50 bg-black/60 backdrop-blur-sm
// Content: w-full max-w-md rounded-xl border border-edge bg-surface-primary p-6
// Spring: type: 'spring', bounce: 0.15, duration: 0.3
// Body: document.body.style.overflow = 'hidden' on open, restore on close
```

### Tests (TDD)

#### Unit Tests
- `crop-image.test.ts`: Verify `getCroppedImg` produces a Blob of expected dimensions (mock canvas)
- `crop-image.test.ts`: Verify WebP fallback to JPEG when `canvas.toBlob('image/webp')` produces wrong type
- `avatar-upload-modal.test.ts`: Renders drop zone in initial state with correct ARIA attributes
- `avatar-upload-modal.test.ts`: Shows file error for files > 2MB
- `avatar-upload-modal.test.ts`: Shows file error for non-image MIME types
- `avatar-upload-modal.test.ts`: Transitions to crop state after valid file selection
- `avatar-upload-modal.test.ts`: Shows "Remove current avatar" when `currentAvatarUrl` is set
- `avatar-upload-modal.test.ts`: Two-step removal confirmation works (first click shows confirm, second click triggers delete)
- `avatar-upload-modal.test.ts`: Calls `onClose` when Escape is pressed in drop zone state
- `avatar-upload-modal.test.ts`: Escape in crop state returns to drop zone (does NOT close modal)
- `avatar-upload-modal.test.ts`: Focus is trapped within modal
- `avatar-upload-modal.test.ts`: Shows storage-not-configured message when presign returns 500
- `avatar-upload-modal.test.ts`: Auto-retries confirm step on failure

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes in `apps/web`
- [ ] All unit tests pass
- [ ] `pnpm lint` passes

#### Manual Verification
- [ ] Drop zone accepts drag-and-drop images
- [ ] Drop zone accepts clipboard paste (Cmd+V with image in clipboard)
- [ ] Drop zone rejects files > 2MB with inline error
- [ ] Drop zone rejects non-image files with inline error
- [ ] Crop tool allows zoom and reposition via mouse/trackpad
- [ ] Crop tool allows keyboard control (arrow keys, +/-)
- [ ] Crop overlay shows rounded-xl mask matching display shape
- [ ] Preview shows cropped image at 64px and 28px sizes
- [ ] "Choose different" resets to drop zone
- [ ] Upload shows progress bar with percentage
- [ ] Upload success closes modal and updates avatar
- [ ] Upload failure shows error with retry
- [ ] Confirm failure auto-retries, then shows specific error
- [ ] "Remove current avatar" shows two-step confirmation
- [ ] Removal shows GitHub avatar preview if available
- [ ] Escape key works correctly in each state
- [ ] Tab key cycles within modal only (focus trap)
- [ ] Screen reader announces state transitions

---

## Phase 5: Organization Settings Tab

### Overview
Build the Organization tab UI with avatar section, general settings (name, slug, org ID), preferences (searchable timezone combobox), permission gating, identity preview card with live feedback, sticky unsaved-changes bar (no `window.confirm()`), and personalization nudge for auto-generated names.

### Implementation

#### 1. Organization Tab Component
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Add `OrganizationTab` inline component (between `ProfileTab` and `TeamTab`) and add tab to navigation

**Tab registration (line 36-42):**
```typescript
const tabs = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'organization', label: 'Organization', icon: Building2 },  // NEW
  { id: 'team', label: 'Team', icon: Users },
  { id: 'billing', label: 'Billing', icon: CreditCard },
  { id: 'api', label: 'API', icon: Key },
  { id: 'danger', label: 'Danger Zone', icon: AlertTriangle },
];
```

Add `Building2`, `Camera`, `Globe`, `Calendar`, `Search` to the Lucide imports.

**Tab rendering:**
```typescript
{activeTab === 'profile' && <ProfileTab onDirtyChange={setProfileDirty} />}
{activeTab === 'organization' && <OrganizationTab onDirtyChange={setOrgDirty} />}
{activeTab === 'team' && <TeamTab />}
// ... rest
```

#### 2. Replace `window.confirm()` for Tab Switching
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Replace the `window.confirm()` in `handleTabSwitch` with a sticky unsaved-changes bar

Instead of blocking with a native dialog, the OrganizationTab (and ProfileTab) render a sticky bottom bar when dirty:

```typescript
// Inside OrganizationTab, at the bottom of the render:
{isDirty && (
  <div className="sticky bottom-0 z-10 -mx-6 mt-6 border-t border-edge bg-surface-primary/95 backdrop-blur-sm px-6 py-3 flex items-center justify-between">
    <span className="text-xs text-content-secondary">Unsaved changes</span>
    <div className="flex gap-2">
      <Button variant="ghost" size="sm" onClick={handleDiscard}>Discard</Button>
      <Button size="sm" onClick={handleSave}>Save Changes</Button>
    </div>
  </div>
)}
```

For tab switching: allow the switch freely (no blocking). The `beforeunload` handler still warns on page refresh/navigation. When the user switches tabs with unsaved changes, the state is discarded (same as clicking "Discard"). The `beforeunload` handler continues to protect against accidental page close.

Update `handleTabSwitch` to simply switch:
```typescript
const handleTabSwitch = (tabId: string) => {
  setActiveTab(tabId);
};
```

#### 3. OrganizationTab Component Structure

```typescript
function OrganizationTab({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const prefersReducedMotion = useReducedMotion();
  const { canManageOrg } = usePermissions();

  // --- State ---
  // Loading/error state (same pattern as ProfileTab)
  // Form fields: name, slug, timezone
  // Initial values for dirty tracking: initialName, initialSlug, initialTimezone
  // Avatar state: avatarUrl, githubAvatarUrl, orgId, createdAt
  // Slug check state: slugStatus ('idle' | 'checking' | 'available' | 'taken' | 'error')
  // Save status: 'idle' | 'saving' | 'saved'
  // Upload modal open state
  // Slug manually edited flag (for auto-suggestion)

  // --- Data Loading ---
  // useEffect → apiClient.getOrgProfile()
  // Populates all fields + initial values
  // Auto-detect timezone if stored value is null: Intl.DateTimeFormat().resolvedOptions().timeZone

  // --- Dirty State ---
  // isDirty = name !== initialName || slug !== initialSlug || timezone !== initialTimezone
  // useEffect(() => { onDirtyChange?.(isDirty); }, [isDirty, onDirtyChange]);

  // --- Slug Validation ---
  // 500ms debounce (not 300ms — reduces flicker)
  // Only trigger when slug.length >= 3 AND slug !== initialSlug
  // Cancel previous request via AbortController when new one fires
  // Show spinner only after debounce fires, not immediately on keystroke
  // Regex enforcement: /^[a-z0-9][a-z0-9-]*[a-z0-9]$/
  // Failure state: if check-slug endpoint fails, show "Couldn't verify" (not blocking save)

  // --- Slug Auto-suggestion ---
  // When name changes AND slug hasn't been manually edited (no keystrokes in slug input):
  //   auto-suggest slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  // Once user types in slug field, disable auto-suggestion

  // --- Keyboard Shortcut ---
  // Cmd+S / Ctrl+S to save (same pattern as ProfileTab)

  // --- Before Unload ---
  // Warn on unsaved changes via beforeunload (same pattern as ProfileTab)

  // --- Save Handler ---
  // Only send changed fields
  // If slug changed:
  //   a. Change save button text to "Save & Update URL"
  //   b. On click, show inline confirmation BEFORE sending:
  //      Amber warning card: "You're changing your workspace URL. The following will be affected:"
  //      - "Commit status contexts on GitHub PRs (e.g., tinyops/{old-slug} → tinyops/{new-slug})"
  //      - "Any bookmarks or shared links containing /org/{old-slug}"
  //      - "API integrations referencing this slug"
  //      Two buttons: "Keep current URL" (secondary) | "Change URL & Save" (primary, warning variant)
  //   c. If user confirms, proceed with save
  // Call apiClient.updateOrgProfile(payload)
  // Toast with undo for name changes (same pattern as ProfileTab)
  // Reset initial values on success
  // Dispatch CustomEvent with new values (see Phase 6)

  // --- Avatar Handlers ---
  // onAvatarChange: update local state, dispatch CustomEvent for sidebar
}
```

#### 4. Tab Sections (top to bottom)

**Section A — Header**
```
Organization Settings (h2)
Manage your organization's identity and preferences
```
When `!canManageOrg`:
```
Organization Settings (h2)
You can view organization details. Only admins can edit.
```

**Section A.1 — Personalization Nudge (conditional)**
When org name matches auto-generated pattern (`/^.+@workspace-/` or `/'s workspace-/`):
```typescript
<div className="rounded-xl border border-accent/20 bg-accent/[0.03] p-4 flex items-start gap-3">
  <Sparkles className="h-4 w-4 text-accent shrink-0 mt-0.5" />
  <div>
    <p className="text-sm text-content-primary">Personalize your workspace</p>
    <p className="text-2xs text-content-tertiary mt-0.5">
      Your workspace name was auto-generated. Give it a name your team will recognize.
    </p>
  </div>
</div>
```

**Section B — Avatar + Org Name (grouped)**
- 64px rounded-xl avatar with hover overlay (camera icon) — click opens upload modal
- Avatar has `tabIndex={0}` and `onKeyDown` (Enter/Space opens modal) for keyboard accessibility
- Text link: "Change avatar" / "Upload avatar" below avatar
- Tooltip on avatar when using GitHub-sourced image: "Pulled from your GitHub organization" (use existing Tooltip component)
- When `!canManageOrg`: avatar shows image but no hover overlay, no text link, tooltip says "Only admins can change the avatar"
- Org name input to the right of avatar
- When `!canManageOrg`: name input disabled with `cursor-not-allowed opacity-60`
- Long names: `max-w-lg` on the form constrains width; preview card uses `truncate`

**Section C — Identity Preview Card**
- Bordered card (`rounded-xl border border-edge bg-surface-secondary/30 p-4`)
- Label: `<Eye className="h-3 w-3" />` "Live preview" (`text-2xs text-content-tertiary`)
- `aria-label="Organization identity preview"`, `aria-live="polite"`
- Shows: sidebar-style preview (28px avatar with `rounded-lg` + org name with `truncate`) and commit-status-style preview (green dot + `tinyops/{slug} — All checks passed`)
- Updates live as user types — NO debounce on preview rendering (only slug check is debounced)
- On value change: brief `ring-2 ring-accent/20` pulse animation (300ms) unless `prefersReducedMotion`
- **Included in skeleton loading state** — shows placeholder shimmer matching layout

**Section D — General (separator above, `h3`)**
- Section header: "General" + "Organization identity and references"
- **URL Slug field**: prefix label (`tinyops.dev/org/`) in a `bg-surface-tertiary/50 border` span, input with slug, availability indicator:
  - Checking: small spinner
  - Available: `<Check className="h-3.5 w-3.5 text-success" />`
  - Taken: `<X className="h-3.5 w-3.5 text-danger" />` + "Already in use"
  - Error: "Couldn't verify" in `text-content-tertiary`
  - Only trigger check when `slug.length >= 3` AND `slug !== initialSlug`
- **Slug change warning** (when slug differs from initial):
  ```
  Changing your workspace URL will affect:
  • Commit status contexts on GitHub PRs (tinyops/{old} → tinyops/{new})
  • Bookmarks and shared links containing /org/{old-slug}
  • API integrations referencing this slug
  ```
  Rendered in `text-2xs text-warning` with `AlertTriangle` icon
- **Organization ID**: read-only code field (`font-mono text-xs bg-surface-secondary`) with `CopyButton` component
  Help text: "Your unique organization identifier. Use when contacting support or integrating with the TinyOps API."
- **Created**: "Organization created on {formatDate(createdAt)}" in `text-2xs text-content-tertiary` with `Calendar` icon
- When `!canManageOrg`: slug input disabled, no availability check

**Section E — Preferences (separator above, `h3`)**
- Section header: "Preferences" + "Organization-wide defaults"
- **Timezone**: Searchable combobox (NOT a raw `<select>` with 400+ items)
  Implementation: custom component using a text input + filtered dropdown:
  ```typescript
  // Group by region prefix, show UTC offset
  // Auto-detect on first load: Intl.DateTimeFormat().resolvedOptions().timeZone
  // Show search input: type to filter (e.g., "new york" matches "America/New_York")
  // Each option: "America / New York (UTC-5)"
  // Keyboard: arrow keys to navigate, Enter to select, Escape to close
  ```
  Help text: "Used for schedule-based rules, freeze windows, and audit timestamps"
  If no rules or freeze windows exist yet, add: "You can change this anytime."
- When `!canManageOrg`: combobox disabled

**Section F — Save Bar + Sticky Unsaved Bar**
- Save Changes button + Cmd+S hint (same pattern as ProfileTab)
- When slug is dirty: button text changes to "Save & Update URL"
- Button states: idle → saving (spinner) → saved (check, 2s) → idle
- Disabled when `!isDirty` or `!canManageOrg` or slug is "taken"
- Hidden entirely when `!canManageOrg`
- **Sticky unsaved-changes bar** renders at bottom when `isDirty` (see section 2 above)
- "Last updated {relativeTime(updatedAt)}" shown at the very bottom in `text-2xs text-content-tertiary`

### Tests (TDD)

#### Unit Tests
- `OrganizationTab` renders loading skeleton initially (including preview card skeleton)
- `OrganizationTab` populates form fields from API response
- `OrganizationTab` auto-detects timezone when stored value is null
- `OrganizationTab` disables inputs when user role is member
- `OrganizationTab` hides save button when user role is member
- `OrganizationTab` shows "Only admins can edit" message for members
- `OrganizationTab` shows personalization nudge when name matches auto-generated pattern
- `OrganizationTab` does NOT show nudge when name is custom
- Dirty state tracks name/slug/timezone changes
- Slug validation shows availability indicator after 500ms debounce
- Slug validation does not fire for slugs < 3 chars
- Slug change shows detailed warning with affected items
- Slug auto-suggestion generates from name when slug not manually edited
- Save button text changes to "Save & Update URL" when slug is dirty
- Save button is disabled when not dirty
- Save handler sends only changed fields
- Save with slug change shows inline confirmation before sending
- CopyButton copies org ID to clipboard
- Identity preview card shows `aria-live="polite"` and updates on input
- Timezone combobox filters options by search text
- Sticky unsaved bar appears when dirty

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes
- [ ] All unit tests pass
- [ ] `pnpm lint` passes

#### Manual Verification
- [ ] Organization tab appears between Profile and Team with Building2 icon
- [ ] Loading skeleton shows during data fetch (including preview card placeholder)
- [ ] Error state shows retry button on fetch failure
- [ ] Personalization nudge appears for auto-generated org names
- [ ] Avatar section displays with correct priority (custom > GitHub > fallback icon)
- [ ] Hover overlay appears on avatar (admin/owner only); keyboard accessible
- [ ] Upload modal opens on avatar click, text link, or Enter key
- [ ] Identity preview card updates live with ring pulse on change
- [ ] Slug field shows prefix label and availability check after 500ms
- [ ] Slug auto-suggests from name until manually edited
- [ ] Slug change warning lists commit status, bookmarks, and API impacts
- [ ] Save with slug change shows inline confirmation with specific consequences
- [ ] Org ID shows with working copy button and help text
- [ ] Timezone combobox is searchable, grouped by region, shows UTC offsets
- [ ] Timezone auto-detects on first load
- [ ] Cmd+S saves the form
- [ ] Sticky unsaved-changes bar appears when dirty with Save/Discard buttons
- [ ] Tab switching does NOT show `window.confirm()` — just switches freely
- [ ] beforeunload still warns on page refresh
- [ ] Save button shows saving → saved → idle states
- [ ] Undo toast reverts name change
- [ ] Members see full read-only view with explanation and disabled inputs
- [ ] Member avatar shows tooltip "Only admins can change the avatar"
- [ ] GitHub avatar shows "Pulled from GitHub" tooltip
- [ ] 100-character org name truncates gracefully in preview card and sidebar

---

## Phase 6: Integration & Polish

### Overview
Update the sidebar to reflect avatar/name changes with optimistic updates, handle edge cases (409 recovery, session expiry), and ensure everything works end-to-end.

### Implementation

#### 1. Sidebar Avatar + Name Update
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Update the `getOrgProfile` call to handle the new `avatarUrl` field, display org name, and listen for optimistic updates

```typescript
// State
const [orgAvatarUrl, setOrgAvatarUrl] = useState<string | null>(null);
const [orgName, setOrgName] = useState('TinyOps');
const [avatarError, setAvatarError] = useState(false);

// Initial fetch — use display priority
useEffect(() => {
  apiClient.getOrgProfile()
    .then((org) => {
      const displayUrl = org?.avatarUrl || org?.githubAvatarUrl;
      if (displayUrl) setOrgAvatarUrl(displayUrl);
      if (org?.name) setOrgName(org.name);
    })
    .catch(() => {});
}, []);

// Optimistic update listener — reads data from CustomEvent detail (no refetch)
useEffect(() => {
  const handler = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (detail?.name !== undefined) setOrgName(detail.name || 'TinyOps');
    if (detail?.avatarUrl !== undefined) {
      setOrgAvatarUrl(detail.avatarUrl);
      setAvatarError(false);
    }
  };
  window.addEventListener('org-profile-updated', handler);
  return () => window.removeEventListener('org-profile-updated', handler);
}, []);

// In render — show org name instead of hardcoded "TinyOps":
<span className="text-sm font-semibold tracking-tight truncate max-w-[120px]">{orgName}</span>
```

#### 2. CustomEvent Dispatch from OrganizationTab
```typescript
// After successful profile save:
window.dispatchEvent(new CustomEvent('org-profile-updated', {
  detail: { name: newName, avatarUrl: currentAvatarUrl }
}));

// After successful avatar change (from modal callback):
window.dispatchEvent(new CustomEvent('org-profile-updated', {
  detail: { avatarUrl: newAvatarUrl }
}));

// After avatar deletion:
window.dispatchEvent(new CustomEvent('org-profile-updated', {
  detail: { avatarUrl: null }
}));
```

#### 3. Edge Cases

**409 Slug conflict recovery:**
When `updateOrgProfile` returns a 409 (slug taken between check and save):
- Only reject the slug field: set `slugStatus = 'taken'`
- Keep name and timezone values intact (do NOT reset the form)
- Show inline error: "This slug was just taken by another organization. Try a different one."
- Move focus to the slug input
- Other pending changes (name, timezone) are NOT lost — user can fix the slug and re-save

**Session expiry during upload:**
- If `getAvatarUploadUrl` or `confirmAvatarUpload` returns 401, the `apiClient` error handler already maps this to "Session expired. Sign in again."
- The modal shows this error inline and does NOT auto-close (user can re-authenticate in another tab, then retry)

**Concurrent edits (two browser tabs):**
- Last write wins (acceptable for v1)
- The CustomEvent only fires within the same tab's `window` context — other tabs will see stale data until page refresh
- Noted as accepted limitation, not a bug

**Very long org name in sidebar:**
- `truncate max-w-[120px]` on the name span prevents layout overflow
- Title attribute shows full name on hover

**Upload succeeds but all confirm retries fail:**
- The uploaded blob remains in storage as an orphan
- The daily cleanup job (Phase 1) will delete it within 24h
- User sees: "Your image was uploaded but we couldn't save it. Try again."

### Tests (TDD)

#### Unit Tests
- Sidebar renders custom avatar when `avatarUrl` is set
- Sidebar falls back to `githubAvatarUrl` when `avatarUrl` is null
- Sidebar falls back to Zap icon when both are null
- Sidebar shows org name from API (not hardcoded "TinyOps")
- Sidebar truncates long org names with ellipsis
- CustomEvent with detail updates sidebar immediately (no refetch)
- CustomEvent without detail field is handled gracefully (no crash)

#### Integration Tests
- Full flow: load org tab → edit name → save → sidebar updates immediately
- Full flow: upload avatar → confirm → sidebar shows new avatar immediately
- Full flow: delete avatar → sidebar falls back to GitHub avatar or icon
- Slug conflict: edit slug to taken value → save → 409 → only slug field shows error, other fields retained
- Session expiry: upload → 401 on confirm → error shown in modal, modal stays open

### Success Criteria

#### Automated Verification
- [ ] `pnpm tsc --noEmit` passes across all packages
- [ ] All tests pass
- [ ] `pnpm lint` passes
- [ ] `pnpm build` succeeds

#### Manual Verification
- [ ] Change org name in settings → sidebar updates immediately (no page refresh)
- [ ] Upload new avatar → sidebar shows it immediately
- [ ] Delete custom avatar → sidebar falls back to GitHub avatar or icon
- [ ] Change slug to taken value → shows "already taken" error, other fields retained
- [ ] Enter 100-char org name → preview card and sidebar truncate gracefully
- [ ] Rapidly switch between tabs → no state leaks, no `window.confirm()` dialogs
- [ ] Refresh page mid-edit → beforeunload warning appears (browser native, acceptable here)
- [ ] Member user sees full read-only org tab
- [ ] Owner user sees full edit capabilities
- [ ] Open two tabs → change name in tab A → tab B shows old name until refresh (accepted)

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary:

| Phase | Unit Tests | Integration Tests |
|-------|-----------|-------------------|
| 1. DB & Storage | 6 (storage utility + cleanup + key validation) | — |
| 2. Backend API | 8 (service + controller + guards + audit) | 7 (HTTP endpoint tests including role freshness) |
| 3. Permissions | 3 (permission constants) | — |
| 4. Avatar Modal | 13 (component + crop utility + a11y + retry) | — |
| 5. Org Tab | 20 (component states + interactions + combobox + nudge) | — |
| 6. Integration | 7 (sidebar + propagation + event handling) | 5 (end-to-end flows + 409 + session) |

Use the `manage-tests` skill when implementing test files to ensure tests follow established standards.

## Performance Considerations

- **Presigned URLs**: Client uploads directly to R2/S3, not proxied through the API server. Zero server CPU for file transfers.
- **Image compression**: `browser-image-compression` reduces the cropped blob before upload, keeping payloads small.
- **Debounced slug check**: 500ms debounce with AbortController prevents excessive API calls during typing.
- **Sidebar update**: Optimistic via CustomEvent detail — no API refetch needed for immediate feedback.
- **Canvas crop**: Runs client-side, no server processing. Export at 256x256 max keeps the blob under 50KB for WebP.
- **Timezone list**: `Intl.supportedValuesOf('timeZone')` is synchronous and cached by the browser. Computed once with `useMemo`.
- **HEAD request in confirm**: Adds one network round-trip (~50ms) but ensures size enforcement server-side.

## Migration Notes

- The `avatar_url` column is nullable with no default — zero-downtime migration, no backfill needed.
- The `GET /api/org/profile` response adds new fields (`avatarUrl`, `timezone`, `createdAt`) — additive change, backwards compatible.
- Old clients that only read `githubAvatarUrl` will continue to work.
- Storage bucket must be created, CORS configured, and env vars set before avatar upload works. The org settings tab (name/slug/timezone) works independently of storage setup.
- The `canManageOrg` permission addition is a type-level breaking change in the shared package — must be an atomic commit updating the type and all three role objects simultaneously.

## Environment Variables Required

```
# Storage (R2 or S3) — only needed for avatar upload
STORAGE_ENDPOINT=https://xxx.r2.cloudflarestorage.com
STORAGE_BUCKET=tinyops-avatars
STORAGE_ACCESS_KEY=xxx
STORAGE_SECRET_KEY=xxx
STORAGE_PUBLIC_URL=https://avatars.tinyops.dev

# The storage bucket MUST have:
# 1. CORS configured to allow PUT from app origins (see Phase 1, Section 4)
# 2. A lifecycle rule or cleanup job for orphaned uploads (see Phase 1, Section 5)
```

## References

- Issue #155: https://github.com/Okekejr/tinyops/issues/155
- Issue #148: https://github.com/Okekejr/tinyops/issues/148
- Settings page: `apps/web/src/app/(dashboard)/settings/page.tsx`
- Org schema: `packages/db/src/schema/organizations.ts`
- Org controller: `apps/api/src/modules/organizations/organizations.controller.ts`
- Org service: `apps/api/src/modules/organizations/organizations.service.ts`
- Org module: `apps/api/src/modules/organizations/organizations.module.ts`
- Sidebar: `apps/web/src/components/dashboard/sidebar.tsx`
- API client: `apps/web/src/lib/api-client.ts`
- Permissions: `packages/shared/src/constants/permissions.ts`
- Team controller (guard chain reference): `apps/api/src/modules/team/team.controller.ts:27`
- RoleFreshnessGuard: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
- Brand identity: `.context/brand-identity.md`
- Existing modal pattern: `apps/web/src/components/team/invite-modal.tsx`
- CopyButton component: `apps/web/src/components/ui/copy-button.tsx`
- Tooltip component: `apps/web/src/components/ui/tooltip.tsx`
- ProfileTab pattern: `apps/web/src/app/(dashboard)/settings/page.tsx:73-435`
