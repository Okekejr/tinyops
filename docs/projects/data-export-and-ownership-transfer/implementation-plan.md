## AI Context Summary

- **Purpose**: Implement self-service data export and ownership transfer in Settings > Danger Zone (issue #234)
- **Use When**: Building export/transfer features, modifying danger zone UI, adding BullMQ processors, or working with org ownership logic
- **Key Components**: danger-tab.tsx, team.service.ts, team.controller.ts, storage.service.ts, notifications.service.ts, email templates, BullMQ processors, Drizzle schemas
- **Critical Dependencies**: Cloudflare R2 (storage), BullMQ/Redis (job queue), Resend (email), Stripe (billing), @aws-sdk/s3-request-presigner (signed URLs)
- **Common Patterns**: NestJS processor extending WorkerHost, NotificationsService.notify(), StorageService with S3Client, ConfirmationModal with type-to-confirm, Framer Motion spring animations
- **Related Files**: `apps/web/src/components/settings/danger-tab.tsx`, `apps/api/src/modules/team/team.service.ts:415-465`, `apps/api/src/common/services/storage.service.ts`, `packages/db/src/schema/organizations.ts`

# Self-Service Data Export & Ownership Transfer — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files for phases 1, 3, 5, and 7

## Overview

Issue #234 replaces the four "Coming soon" placeholders in Settings > Danger Zone with two fully functional features:

1. **Data Export** — Async ZIP archive generation of all org data, uploaded to R2 with signed download URLs, email + in-app notifications, 7-day link expiry, 1/24h rate limit
2. **Transfer Ownership** — 2-step confirmation flow (select admin + type slug), atomic role swap, 24h undo grace period via email token, Stripe customer email update, session invalidation

The ownership transfer backend already exists (`team.service.ts:415-465`). The export feature is entirely new but follows established BullMQ processor patterns.

## Current State Analysis

### What Exists

| Component | Status | File |
|-----------|--------|------|
| Transfer ownership atomic transaction | Complete | `apps/api/src/modules/team/team.service.ts:415-465` |
| Transfer API endpoint with guards | Complete | `apps/api/src/modules/team/team.controller.ts:169-181` |
| Transfer validation schema | Complete | `packages/shared/src/validation/team-schema.ts` |
| Transfer API client method | Complete | `apps/web/src/lib/api-client.ts:521-525` |
| Danger tab UI (placeholders) | Placeholder | `apps/web/src/components/settings/danger-tab.tsx` |
| Audit CSV export (single table) | Complete | `apps/api/src/modules/team/team.service.ts:560-606` |
| R2 storage (upload URLs only) | Partial | `apps/api/src/common/services/storage.service.ts` |
| BullMQ processor pattern | Established | `apps/api/src/modules/notifications/email.processor.ts` |
| Notification pipeline | Complete | `apps/api/src/modules/notifications/notifications.service.ts` |
| 24 email templates | Complete | `packages/email/src/templates/` |
| Role freshness guard (5-min cache) | Complete | `apps/api/src/modules/auth/guards/role-freshness.guard.ts` |
| Confirmation modal with type-to-confirm | Complete | `apps/web/src/components/ui/confirmation-modal.tsx` |

### Key Discoveries

- `transferOwnership()` at `team.service.ts:415` does the atomic swap but does NOT send email notifications or write an undo token — these must be added
- `StorageService` only generates upload URLs (`PutObjectCommand`). We need `GetObjectCommand` for download URLs
- `RoleFreshnessGuard` caches roles for 5 minutes on reads, always checks DB on writes. After transfer, the old owner's next write operation detects the role change immediately, but reads may lag up to 5 min
- The `email.processor.ts` pattern uses `@Processor('queue-name', { concurrency: N })` extending `WorkerHost`
- Audit export already caps at 10,000 rows with CSV sanitization
- `@aws-sdk/s3-request-presigner` is already installed (`apps/api/package.json`)
- `archiver` (ZIP library) is NOT installed — must add: `pnpm --filter @tinyops/api add archiver @types/archiver`
- `@aws-sdk/lib-storage` is NOT installed — must add for streaming multipart uploads: `pnpm --filter @tinyops/api add @aws-sdk/lib-storage`
- `@nestjs/throttler` is NOT installed — must add for undo endpoint rate limiting: `pnpm --filter @tinyops/api add @nestjs/throttler`. Register `ThrottlerModule.forRoot({ throttlers: [{ ttl: 3600000, limit: 60 }] })` in `app.module.ts` and apply `ThrottlerGuard` globally or per-controller with `@UseGuards(ThrottlerGuard)`
- The API client `request()` function passes options directly to `fetch()` — body must use `JSON.stringify()`, NOT raw objects
- `BullModule.registerQueue()` goes in each feature module, NOT in `app.module.ts` (pattern: see `notifications.module.ts:22`)
- `StorageModule` is `@Global()` — no explicit import needed in consuming modules
- `membershipCache` in `role-freshness.guard.ts` is module-scoped and only clears the local instance cache (not cross-instance in multi-process deployments)
- Next migration number: 0032 (approximate — generate at implementation time via `drizzle-kit generate`, not pre-assigned, since concurrent PRs may claim this number)

## What We're NOT Doing

- Delete Organization flow (separate issue)
- Delete Account flow (separate issue)
- Recurring/scheduled exports (potential future enhancement)
- Export format selection (CSV vs JSON) — shipping JSON-only inside ZIP
- Data import/restore from export archives

## Implementation Approach

**Build order:** Transfer UI first (backend exists), then data export (new infrastructure).

Eight phases, each independently testable:

1. **Database schema** — New tables for both features
2. **Storage service** — Add download URL generation
3. **Transfer backend enhancements** — Undo tokens, email notifications, Stripe email update, session cache invalidation
4. **Transfer frontend** — 2-step dialog with admin selection, confirmation, premium animations
5. **Export backend** — BullMQ processor, R2 streaming, rate limiting, progress tracking
6. **Export email templates** — Ready, failed, confirmation emails
7. **Export frontend** — 6-state card with selection dialog, progress, download, rate limit, failure states
8. **Integration testing and edge cases** — End-to-end flows, mobile responsive, accessibility

---

## Phase 1: Database Schema

### Overview
Add two new tables: `data_exports` for tracking export jobs and `ownership_transfers` for tracking transfers with undo capability.

### Implementation

#### 1. Data Exports Schema
**File**: `packages/db/src/schema/data-exports.ts` (new)

```typescript
import { pgTable, uuid, varchar, jsonb, integer, bigint, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';

export const dataExports = pgTable(
  'data_exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    requestedBy: uuid('requested_by')
      .references(() => users.id)
      .notNull(),
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    // 'pending' | 'processing' | 'ready' | 'failed' | 'expired'
    includes: jsonb('includes').$type<string[]>().notNull(),
    // ['rules', 'audit_logs', 'team', 'integrations', 'settings', 'policies', 'executions']
    progress: integer('progress').default(0).notNull(),
    currentStep: varchar('current_step', { length: 50 }),
    fileKey: varchar('file_key', { length: 500 }),
    fileSize: bigint('file_size', { mode: 'number' }),
    fileName: varchar('file_name', { length: 255 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    error: varchar('error', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_data_exports_org_status').on(table.orgId, table.status),
    index('idx_data_exports_org_created').on(table.orgId, table.createdAt),
    uniqueIndex('idx_data_exports_active_per_org')
      .on(table.orgId)
      .where(sql`status IN ('pending', 'processing')`),
  ],
);
```

#### 2. Ownership Transfers Schema
**File**: `packages/db/src/schema/ownership-transfers.ts` (new)

```typescript
import { pgTable, uuid, varchar, timestamp, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';
import { users } from './users';

export const ownershipTransfers = pgTable(
  'ownership_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    fromUserId: uuid('from_user_id')
      .references(() => users.id)
      .notNull(),
    toUserId: uuid('to_user_id')
      .references(() => users.id)
      .notNull(),
    status: varchar('status', { length: 20 }).notNull().default('completed'),
    // 'completed' | 'undone'
    undoToken: varchar('undo_token', { length: 64 }).unique(),
    undoExpiresAt: timestamp('undo_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_ownership_transfers_undo_token').on(table.undoToken),
    index('idx_ownership_transfers_org').on(table.orgId),
  ],
);
```

#### 3. Schema Index Export
**File**: `packages/db/src/schema/index.ts`
**Changes**: Add exports for the two new schema files.

#### 4. Migration File
**File**: `packages/db/src/migrations/0032_data_export_and_ownership_transfers.sql`

```sql
CREATE TABLE IF NOT EXISTS data_exports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id),
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  includes JSONB NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  current_step VARCHAR(50),
  file_key VARCHAR(500),
  file_size BIGINT,
  file_name VARCHAR(255),
  expires_at TIMESTAMPTZ,
  error VARCHAR(500),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_data_exports_org_status
  ON data_exports (org_id, status);
CREATE INDEX IF NOT EXISTS idx_data_exports_org_created
  ON data_exports (org_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_data_exports_active_per_org
  ON data_exports (org_id)
  WHERE status IN ('pending', 'processing');

CREATE TABLE IF NOT EXISTS ownership_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  from_user_id UUID NOT NULL REFERENCES users(id),
  to_user_id UUID NOT NULL REFERENCES users(id),
  status VARCHAR(20) NOT NULL DEFAULT 'completed',
  undo_token VARCHAR(64) UNIQUE,
  undo_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  undone_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ownership_transfers_undo_token
  ON ownership_transfers (undo_token);
CREATE INDEX IF NOT EXISTS idx_ownership_transfers_org
  ON ownership_transfers (org_id);
```

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- Schema exports are importable and have correct column types
- Migration SQL is valid and idempotent (IF NOT EXISTS)

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/db build` passes
- [ ] Migration applies successfully with `drizzle-kit generate` then `db:migrate`
- [ ] TypeScript compiles with new schema types

#### Manual Verification
- [ ] Tables appear in database with correct columns and indexes
- [ ] Foreign key constraints work (cascade delete on org deletion)

---

## Phase 2: Storage Service — Download URL Generation

### Overview
Extend the existing `StorageService` to support presigned download URLs and streaming uploads for export archives.

### Implementation

#### 1. Add Download URL and Upload Stream Methods
**File**: `apps/api/src/common/services/storage.service.ts`
**Changes**: Add `generateDownloadUrl()` and `uploadBuffer()` methods.

```typescript
import { GetObjectCommand } from '@aws-sdk/client-s3';
// Add to existing imports

async generateDownloadUrl(key: string, expiresInSeconds = 3600): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: this.bucket,
    Key: key,
  });
  return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
}

async uploadBuffer(key: string, buffer: Buffer, contentType: string): Promise<void> {
  const command = new PutObjectCommand({
    Bucket: this.bucket,
    Key: key,
    Body: buffer,
    ContentType: contentType,
  });
  await this.client.send(command);
}

// Add to file imports:
// import { Readable } from 'node:stream';
// import { Upload } from '@aws-sdk/lib-storage';
// Use STATIC import (not dynamic) so missing dependency is caught at build time, not runtime
async uploadStream(key: string, stream: Readable, contentType: string): Promise<void> {
  const upload = new Upload({
    client: this.client,
    params: {
      Bucket: this.bucket,
      Key: key,
      Body: stream,
      ContentType: contentType,
    },
    partSize: 5 * 1024 * 1024, // 5MB parts
  });
  await upload.done();
}
```

The `GetObjectCommand` import needs adding. The existing `PutObjectCommand` is already imported.

#### 2. Add Export Key Validation
**File**: `apps/api/src/common/services/storage.service.ts`

```typescript
private static readonly EXPORT_KEY_REGEX = /^exports\/[a-f0-9-]+\/[a-f0-9-]+\.zip$/;

validateExportKey(key: string, orgId: string): boolean {
  if (!StorageService.EXPORT_KEY_REGEX.test(key)) return false;
  return key.startsWith(`exports/${orgId}/`);
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `generateDownloadUrl()` produces a URL with the correct bucket and key
- `uploadBuffer()` sends the buffer with correct content type
- `validateExportKey()` accepts valid export keys and rejects invalid ones

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles with new methods
- [ ] Unit tests pass for download URL generation

#### Manual Verification
- [ ] Signed download URL works with a test file on R2

---

## Phase 3: Transfer Backend Enhancements

### Overview
Enhance the existing `transferOwnership()` to: record the transfer with an undo token, send email notifications to both parties, update Stripe customer email, invalidate the role freshness cache, and expose an undo endpoint.

### Implementation

#### 1. Enhance Transfer Ownership Service
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: Modify `transferOwnership()` to write an `ownership_transfers` record with undo token, send notifications, and clear cache.

**Module dependency (CRITICAL — app will crash without this)**: Add `BillingModule` to `TeamModule.imports` array and inject `BillingService` in `TeamService` constructor. Current `TeamModule.imports`: `[AuthModule, OrganizationsModule, NotificationsModule]` — add `BillingModule`. Check for circular dependency: `BillingModule` imports `NotificationsModule`, `TeamModule` also imports `NotificationsModule` — this is fine (shared dependency, not circular). If `BillingModule` ever needs `TeamService`, use `forwardRef()`.

The enhanced method should:
1. Validate the target is an admin (existing)
2. Run the atomic transaction — **EXPANDED to include undo token creation inside the same transaction** to prevent partial-failure states (transfer commits but undo record fails):
   ```
   await db.transaction(async (tx) => {
     // a. Update organizations.ownerId (existing)
     // b. Update orgMembers roles for both users (existing)
     // c. Generate 64-char random undo token via randomBytes(32).toString('hex')
     // d. Insert ownershipTransfers record with undoExpiresAt = now + 24h
   });
   ```
   If any step fails, the entire transaction rolls back — no state where ownership transferred but no undo record exists.
5. Clear the `membershipCache` entries for both users via exported `clearMembershipCache()` function (note: only clears local instance cache — in multi-process deployments, other instances rely on the 5-min TTL expiry, which is acceptable since write operations always check DB fresh)
6. Send notification to old owner via `NotificationsService.notify()` with `emailTemplateId: 'transfer-complete-old-owner'` — includes undo link. **Recipients structure** (MUST be explicit — empty `recipients: []` sends nothing):
   ```typescript
   recipients: [{ userId: currentOwnerId, email: oldOwnerEmail, reason: 'owner' }]
   ```
7. Send notification to new owner via `NotificationsService.notify()` with `emailTemplateId: 'transfer-complete-new-owner'`, `category: 'ownership_transfer'`, `recipients: [{ userId: newOwnerId, email: newOwnerEmail, reason: 'new_owner' }]` — includes billing responsibility info and what changed. **CRITICAL**: In `apps/api/src/modules/notifications/constants.ts`:
  - Add `'ownership_transfer'` to `MANDATORY_CATEGORIES` so this email CANNOT be suppressed by notification preferences
  - Add `'ownership_transfer'` to `QUIET_HOURS_EXEMPT_CATEGORIES` (currently `['billing', 'security', 'rule_alerts', 'system_alerts']`) so delivery is NOT delayed during quiet hours — a security-critical ownership change email arriving hours late defeats its purpose
  - Add `'ownership_transfer'` to `DEFAULT_PREFERENCES` map for consistency with the notification preferences UI
8. If Stripe is configured and org has `stripeCustomerId`, update the Stripe customer email to the new owner's email. Make this non-blocking (try/catch + log failure). If Stripe update fails, include a note in the new owner's email: "Please update your billing email in Settings > Billing."
9. Write audit event (existing, already works)

```typescript
// New method signature (returns transferId for undo tracking)
async transferOwnership(
  orgId: string,
  newOwnerId: string,
  currentOwnerId: string,
): Promise<{ success: boolean; transferId: string }>
```

**API client update required**: The existing `transferOwnership` method in `apps/web/src/lib/api-client.ts:521-525` returns `request<{ success: boolean }>`. Update the generic type to `request<{ success: boolean; transferId: string }>` to match the enhanced return type. The `transferId` is used by the frontend to show the in-app undo banner.

#### 2. Add Undo Transfer Method
**File**: `apps/api/src/modules/team/team.service.ts`
**Changes**: New method `undoTransfer()`.

```typescript
async undoTransfer(undoToken: string): Promise<{ success: boolean; orgName: string }> {
  // 1. Atomically claim the undo to prevent double-undo race:
  //    UPDATE ownership_transfers SET status='undone', undone_at=now()
  //    WHERE undo_token=$1 AND status='completed' AND undo_expires_at > now()
  //    RETURNING *
  //    If 0 rows returned: token invalid, expired, or already undone
  // 2. Run reverse atomic transaction (swap roles back, update ownerId)
  // 3. Clear membership cache for both users
  // 4. Send notifications to both parties about the reversal via NotificationsService.notify()
  //    with emailTemplateId: 'transfer-undone'
  // 5. Write audit event for the undo
  // 6. If Stripe configured, revert customer email (non-blocking)
}
```

**Error responses:**
- Token not found or invalid format → 400 `{ error: 'invalid_token' }`
- Token expired (undoExpiresAt < now) → 410 `{ error: 'token_expired' }`
- Already undone (status='undone') → 409 `{ error: 'already_undone' }`

#### 3. Add List Admins Endpoint
**File**: `apps/api/src/modules/team/team.controller.ts`
**Changes**: New `GET /api/team/admins` endpoint for the transfer dialog.

```typescript
@Get('admins')
@Roles('owner')
async listAdmins(@Req() req: AuthenticatedRequest): Promise<{
  admins: Array<{
    userId: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    adminSince: string;
  }>;
}>
```

This filters `orgMembers` where `role = 'admin'` and joins with `users` for profile data. Note: `adminSince` maps to `orgMembers.createdAt` — the schema has no role-change timestamp. This is slightly imprecise (it shows when they joined the org, not when they became admin), but querying audit events for the exact promotion date is expensive and unnecessary for this UI. Label it "Member since" in the UI if precision matters.

#### 4. Add Undo Transfer Endpoint (Separate Controller)
**File**: `apps/api/src/modules/team/transfer-undo.controller.ts` (new)

The undo endpoint CANNOT live on `TeamController` because that class has class-level `@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)`. NestJS applies class-level guards to all routes — there is no per-method bypass. Create a separate controller without auth guards.

```typescript
@Controller('api/team')
@UseGuards(ThrottlerGuard)
export class TransferUndoController {
  constructor(private readonly teamService: TeamService) {}

  @Post('transfer-undo')
  @Throttle({ default: { limit: 5, ttl: 3600 } })
  async undoTransfer(
    @Body() body: { token: string },
  ): Promise<{ success: boolean; orgName: string }>
  // MUST validate body with undoTransferSchema before passing to service:
  // const validated = validate(undoTransferSchema, body);
}
```

```typescript
  @Post('transfer-undo-info')
  @Throttle({ default: { limit: 10, ttl: 3600 } })
  async getUndoInfo(
    @Body() body: { token: string },
  ): Promise<{ orgName: string; fromUserName: string; toUserName: string; createdAt: string; expiresAt: string; status: string }>
  // POST (not GET) to keep the token out of URL query strings, server logs, and referrer headers.
  // Returns 404 for invalid tokens, 410 for expired tokens.
  // Validate body with undoTransferSchema.
```

**Security measures:**
- IP-based rate limiting: 5 attempts per IP per hour via `@nestjs/throttler`. Requires `@UseGuards(ThrottlerGuard)` on the controller. See Key Discoveries for installation instructions.
- Token is 256-bit entropy (64 hex chars) — brute-force impractical but rate limiting is defense-in-depth
- Token is single-use: the atomic `UPDATE ... WHERE status='completed'` ensures only one successful undo
- No auth required: the token IS the authorization. The undo link in the email is the sole access path.
- Register `TransferUndoController` in `TeamModule.controllers` array

#### 5. Export Cache Clear Function from Role Freshness Guard
**File**: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
**Changes**: Export a function to clear specific cache entries.

```typescript
export function clearMembershipCache(userId: string, orgId: string): void {
  // Key format MUST match the guard's format: `${userId}:${orgId}` (userId first, orgId second)
  membershipCache.delete(`${userId}:${orgId}`);
}
```

**Architectural note**: This creates a cross-module direct import (`team.service.ts` imports from `auth/guards/`). This is functional because `membershipCache` is module-scoped and the exported function accesses it directly. While atypical for NestJS (not an injected dependency), it's the simplest approach given the cache is an in-memory Map. An alternative would be an injectable `MembershipCacheService`, but that's over-engineering for a single-use utility. If this pattern becomes common in future, refactor to a shared service.

#### 6. Stripe Customer Email Update
**File**: `apps/api/src/modules/billing/billing.service.ts`
**Changes**: New method to update Stripe customer email.

```typescript
async updateCustomerEmail(orgId: string, newEmail: string): Promise<void> {
  // Lookup org.stripeCustomerId
  // If exists, call stripe.customers.update(customerId, { email: newEmail })
}
```

#### 7. Add Shared Validation Schema
**File**: `packages/shared/src/validation/team-schema.ts`
**Changes**: Add schema for undo transfer.

```typescript
export const undoTransferSchema = z.object({
  token: z.string().length(64).regex(/^[a-f0-9]+$/),
});
```

#### 8. Add API Client Methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `listAdmins()` and `undoTransfer()`.

```typescript
listAdmins: () =>
  request<{ admins: Array<{ userId: string; name: string; email: string; avatarUrl: string | null; adminSince: string }> }>('/api/team/admins'),

getUndoInfo: (token: string) =>
  request<{ orgName: string; fromUserName: string; toUserName: string; createdAt: string; expiresAt: string; status: string }>('/api/team/transfer-undo-info', {
    method: 'POST',
    body: JSON.stringify({ token }),
  }),

undoTransfer: (token: string) =>
  request<{ success: boolean; orgName: string }>('/api/team/transfer-undo', {
    method: 'POST',
    body: JSON.stringify({ token }),
  }),
```

**Important**: The `request()` helper passes options directly to `fetch()`, which expects `BodyInit` (string). All existing API client methods use `JSON.stringify()` for the body. Using a raw object would send `[object Object]`.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- `transferOwnership()` creates an `ownershipTransfers` record with valid undo token
- `transferOwnership()` clears membership cache for both users
- `undoTransfer()` reverses the role swap atomically
- `undoTransfer()` rejects expired tokens (24h+)
- `undoTransfer()` rejects already-undone transfers
- `undoTransfer()` rejects invalid/missing tokens
- `listAdmins()` returns only users with role='admin'
- `listAdmins()` returns empty array when no admins exist
- `updateCustomerEmail()` calls Stripe API when configured
- `updateCustomerEmail()` no-ops when Stripe is not configured

#### Integration Tests
- Full transfer + undo cycle: transfer ownership, verify roles, undo, verify roles reverted
- Transfer notifications sent to both parties
- Stripe customer email updated after transfer

### Success Criteria

#### Automated Verification
- [ ] All unit tests pass
- [ ] TypeScript compiles
- [ ] API endpoint returns correct response shapes

#### Manual Verification
- [ ] Transfer creates record in `ownership_transfers` table
- [ ] Undo link in email works within 24h
- [ ] Undo link rejected after 24h
- [ ] Both parties receive email notifications
- [ ] Stripe customer email updates correctly (if Stripe configured)

---

## Phase 4: Transfer Frontend — 2-Step Dialog with Premium Animations

### Overview
Replace the "Coming soon" badge on the Transfer Ownership card with a fully interactive 2-step dialog: admin selection (step 1) and type-to-confirm with role swap visualization (step 2).

### Implementation

#### 1. Transfer Ownership Dialog Component
**File**: `apps/web/src/components/settings/transfer-ownership-dialog.tsx` (new)

**State machine:**
```typescript
type TransferState =
  | { step: 'select'; admins: Admin[] }
  | { step: 'confirm'; selected: Admin }
  | { step: 'processing' }
  | { step: 'success'; newOwner: Admin }
  | { step: 'error'; message: string };
```

**Dialog wrapper**: Use the existing `<Dialog>` component (`apps/web/src/components/ui/dialog.tsx`) as the base — it already handles focus trapping, body scroll lock, Escape key, backdrop click dismiss, reduced motion, and mobile responsiveness. Do NOT rebuild these. Compose `alertdialog` role on top:

```tsx
<Dialog open={open} onClose={canDismiss ? onClose : () => {}}>
  <DialogContent size="md" aria-labelledby="transfer-title" aria-describedby="transfer-desc">
    {/* Step content via AnimatePresence */}
  </DialogContent>
</Dialog>
```

**ARIA note**: The existing Dialog component renders its wrapper `motion.div` with `role="dialog"` hardcoded (line ~100). To support `alertdialog`, modify the Dialog component:

1. Update `DialogProps`: add `role?: 'dialog' | 'alertdialog'` (default: `'dialog'`)
2. Destructure in component: `const { open, onClose, children, role = 'dialog' } = props`
3. Pass to `motion.div`: `role={role}`

This avoids conflicting ARIA roles (putting `role="alertdialog"` on a child while parent has `role="dialog"` confuses screen readers). If this modification is not desired, omit `alertdialog` entirely — `role="dialog"` is acceptable since the Dialog already manages focus and prevents background interaction.

**Escape key behavior per step:**
- Step 1 (select admin): Escape closes dialog entirely (default Dialog behavior)
- Step 2 (confirm): Escape goes BACK to step 1. Implementation: use the simpler approach — pass a custom `onClose` to `Dialog` during step 2 that calls `setStep('select')` instead of closing the dialog: `onClose={step === 'confirm' ? () => setDirection(-1); setStep('select') : onClose}`. This avoids fighting with the Dialog's Escape handler entirely — the Dialog calls `onClose`, we intercept it at step 2 to navigate back instead of closing. No `stopImmediatePropagation` needed.
- Processing: Escape does nothing (pass `onClose={() => {}}`)
- Success: Escape closes dialog (default behavior)

**Loading state (before step 1)**: On dialog open, fetch admins via `listAdmins()`. Show a skeleton while loading:
- 3 placeholder rows: `h-12 rounded-lg bg-bg-raised animate-pulse` each
- Duration: typically <200ms but handle slow connections
- `aria-busy="true"` on the dialog content

**Step 1 — Admin Selection:**
- Title: "Transfer Ownership" with "Step 1 of 2" subtitle (use a 2-dot progress indicator: `flex gap-2` with `w-2 h-2 rounded-full`, active = `bg-accent`, inactive = `bg-line-default`)
- Rich radio group (`role="radiogroup"` with `aria-label="Select new owner"`) of admins with:
  - Avatar (32px), name, email, "Admin since [date]"
  - Each row: `flex items-center gap-3 p-3 rounded-lg cursor-pointer` with hover/selected states
  - Selected: `bg-accent/5 border border-accent/20`
  - 44px minimum touch target height for mobile
- Footer: Cancel (ghost) + Continue (secondary, disabled until selection)
- **No-admins empty state:** "No admins available. You can only transfer ownership to an admin. Promote a team member first." with "Go to Team Settings" button (opens Team tab in same window — dialog closes). When user returns to Danger tab later, the dialog shows the updated admin list.
- **Stripe past-due warning:** If `org.paymentStatus !== 'active'`, show warning banner: "This organization has an outstanding payment issue. The new owner will be responsible for resolving it."

**Step 2 — Confirmation:**
- Title: "Confirm Transfer" with "Step 2 of 2" subtitle
- **Role swap visualization** — compact card showing:
  - Row 1: `[Your avatar] You → Admin`
  - Row 2: `[Their avatar] [Name] → Owner` with crown icon (`initial={{ scale: 0, rotate: -15 }} animate={{ scale: 1, rotate: 0 }}` with `{{ type: 'spring', stiffness: 200, damping: 25 }}` — gentle entrance, no bounce, appropriate for destructive action context)
- Consequences list (dot-separated, not disc bullets):
  - "[Name] will have full control of [Org Name]"
  - "You will become an admin"
  - "All your data, rules, and history remain unchanged. You keep full access as an admin."
  - "All integrations and automations will continue running normally"
  - "All team members keep their current roles"
  - "Both parties will receive email confirmation"
  - "You can undo this within 24 hours via email"
- Type-to-confirm input: `Type "[org-slug]" to confirm` — display the slug in a `font-mono font-medium text-content-primary` code-styled span so the user can visually copy it. Add a small helper below: `text-2xs text-content-tertiary` "This is your organization's unique identifier."
  - Case-insensitive comparison
  - `spellCheck={false}`, `autoComplete="off"`, `text-base` on mobile (prevents iOS zoom)
  - `aria-describedby` pointing to instruction text
  - `aria-invalid={input.length > 0 && input.toLowerCase() !== orgSlug.toLowerCase()}` — only marks invalid when user has typed something wrong, not when empty
- Footer: Back (ghost) + "Transfer Ownership" (danger-solid, disabled until slug matches)
  - Right icon: `ArrowRight` from `lucide-react` on the button
  - Shows `Loader2 animate-spin` when processing

**Processing state:**
- Crown icon with `animate-pulse` (not spin)
- "Transferring ownership..." centered text
- Indeterminate progress bar
- Dialog NOT closeable: pass `onClose={() => {}}` to Dialog wrapper. Keep Escape handler active but noop (prevents keydown propagation to parent handlers).
- `aria-busy="true"` on dialog content
- `<span id="processing-status" aria-live="assertive">Transfer in progress. Please wait.</span>` for screen reader announcement

**Success state:**
- `CheckCircle2` icon with `motion` scale-in animation (`initial={{ scale: 0 }} animate={{ scale: 1 }}` with `{{ type: 'spring', stiffness: 300, damping: 20, delay: 0.1 }}`)
- "Done. [Name] now owns [Org Name]." heading (personal copy, not generic)
- "You are now an admin. You'll get an email with a 24-hour undo link, just in case."
- "Done" button — closes dialog and triggers session refresh. **Sequence**: (1) Optimistically set local `isOwner = false` in the DangerTab component state so the Transfer card hides immediately. (2) Call NextAuth `update()` to refetch session. (3) Call `router.refresh()` to re-render server components with fresh data. (4) If NextAuth JWT callback does NOT re-query DB for `orgRole` on refresh (common in NextAuth v4), the session may still show stale role — the optimistic local state handles this for the current page, and full accuracy comes on next page navigation or `window.location.reload()`. Do NOT call `signOut()`.
- Auto-close countdown: "Closing in [X]s..." text below Done button, 6-second countdown (longer than default since this is a significant action — users may want to read or screenshot). If the user interacts (moves mouse, scrolls, types) during countdown, pause it. Click "Done" for immediate close.

**Error state:**
- `AlertTriangle` icon
- Error message from API
- "Try Again" button (returns to step 1 with refreshed admin list)
- **Specific error handling:**
  - 404 "Target member not found" → "This person is no longer an admin. Please select someone else." → returns to step 1 with auto-refreshed admin list
  - 403 "Not owner" → "You are no longer the owner of this organization. This page will refresh." → auto-refresh after 3s
  - 401 "Unauthorized" → "Your session has expired. Please refresh the page and sign in again." → auto-redirect to login after 3s
  - 500 / network error → "Something went wrong. Please try again." → "Try Again" returns to step 1
  - "Organization not found" → "This organization no longer exists. Redirecting..." → redirect to `/dashboard`

**Admin list fetch error**: If `GET /api/team/admins` returns 500 on dialog open, show the button disabled with tooltip "Unable to load admins. Please refresh the page." instead of opening an empty dialog.

**Export preview fetch error**: If `getExportPreview()` returns 500 inside the selection dialog, show inline error with "Retry" button. Do not show a permanently loading dialog.

**Animation specifications:**
- Step transitions: `AnimatePresence mode="wait"` with `key={step}` and `custom={direction}` for bidirectional animation:
  - Forward (step 1 → 2): Enter from right `{{ opacity: 0, x: 20 }}`, exit to left `{{ opacity: 0, x: -20 }}`
  - Backward (step 2 → 1 via "Back"): Enter from left `{{ opacity: 0, x: -20 }}`, exit to right `{{ opacity: 0, x: 20 }}`
  - Track direction in state: `const [direction, setDirection] = useState<1 | -1>(1)`
  - Transition: `{{ type: 'spring', bounce: 0.15, duration: 0.3 }}`
- Crown icon in step 2: `initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }}` with `{{ type: 'spring', stiffness: 300, damping: 20 }}`. **Do NOT use `layoutId`** — it won't work with `AnimatePresence mode="wait"` because step 1 unmounts before step 2 mounts. Simple spring scale-in on step 2 is cleaner and more reliable.
- Success icon: `{{ type: 'spring', stiffness: 300, damping: 20, delay: 0.1 }}`
- All animations respect `prefers-reduced-motion` via `useReducedMotion()` — fallback to opacity-only transitions

**Accessibility:**
- Dialog uses existing `<Dialog>` component which handles focus trapping and scroll lock
- `role="alertdialog"` with `aria-labelledby="transfer-title"` and `aria-describedby="transfer-desc"` on `<DialogContent>`
- `role="radiogroup"` with `aria-label="Select new owner"` on admin list, `role="radio"` + `aria-checked` on each item
- Arrow keys navigate radio options, Enter/Space selects
- Focus returns to trigger button on close
- Processing: `aria-busy="true"` on dialog, `<span aria-live="assertive">` for status text
- Mobile: all touch targets minimum 44px, type-to-confirm input uses `text-base` (prevents iOS zoom)

#### 2. Update Danger Tab
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Changes**: Replace the Transfer Ownership "Coming soon" card with the interactive card + dialog trigger.

The card keeps the same visual structure but replaces:
- `<Badge variant="default" size="sm">Coming soon</Badge>` → `<Button variant="danger" size="sm" onClick={() => setTransferOpen(true)} disabled={adminCount === 0}>Transfer Ownership</Button>` (use `variant="danger"` for the trigger — subtle styling appropriate for a card-level CTA. Reserve `variant="danger-solid"` for the final confirmation button inside the dialog where maximum severity signaling is needed)
- If `adminCount === 0`, show disabled button with tooltip: "Promote a team member to admin first"
- Pre-fetch admin count on DangerTab mount for owners: lightweight `GET /api/team/admins` (data is small, tab is owner-gated). Store count in state. **While fetching**: show button as skeleton (`w-32 h-8 rounded bg-bg-raised animate-pulse`) — prevents user clicking before admin count is known.
- Remove the "Contact hello@tinyops.cc" fallback text
- Add: `<p className="text-2xs text-content-tertiary mt-2">You can undo this within 24 hours. After that, only the new owner can transfer back.</p>`
- **In-app undo banner (redundant path — not email-only)**: For 24h after a transfer, show a banner at the top of the Danger tab with a DIRECT undo link: "Ownership was transferred to [Name] [time ago]. [Undo Transfer]" — the link navigates to the undo page with the token (same URL as the email link). This ensures users can undo even if their email is delayed, in spam, or notification preferences suppress it. Query `ownershipTransfers` for recent completed transfers where `fromUserId = currentUser` and `undoExpiresAt > now`. Add the in-app notification via `NotificationsService.notify()` with `actionUrl` pointing to the undo page — this puts the undo link in the notification bell too. Banner and notification auto-dismiss after 24h or if undone.
- Render `<TransferOwnershipDialog open={transferOpen} onClose={() => setTransferOpen(false)} />` below

#### 3. Transfer Undo Page
**File**: `apps/web/src/app/transfer-undo/page.tsx` (new — OUTSIDE the `(dashboard)` layout group)

**IMPORTANT**: This page MUST live outside the `(dashboard)` layout because that layout requires authentication (sidebar, session check). The undo endpoint has no auth guards — the token IS authorization. Placing it under `(dashboard)` would redirect unauthenticated users to login, breaking the email-link flow. Use a minimal layout with just the TinyOps logo and centered card.

**Middleware update required**: Add `/transfer-undo` to the public pages list in `apps/web/src/middleware.ts` (the `PUBLIC_PAGES` set or prefix check). Without this, unauthenticated users clicking the email link will be redirected to `/login`.

A standalone page that handles the undo link from the email. **CRITICAL: Do NOT auto-execute the undo on page load.** Email link scanners (antivirus, Outlook SafeLinks, etc.) follow URLs automatically. If the undo executes on mount, a link scanner could silently reverse the transfer.

**Flow:**
1. Reads `?token=...` from URL params
2. Shows a confirmation screen (NOT processing): centered card (`max-w-sm mx-auto mt-24`) with:
   - Logo at top
   - Title: "Reverse Ownership Transfer"
   - Body: "You're about to reverse the ownership transfer. [Org Name] will be transferred back to you."
   - `<Button variant="danger" size="sm">Reverse Transfer</Button>` — user must explicitly click
   - "Changed your mind? You can close this page."
3. On button click → processing state: `Loader2 animate-spin`, "Reversing ownership transfer...", `aria-busy="true"`
4. Success: "Ownership of [Org Name] has been restored to you. Redirecting to settings..." → auto-redirect after 3s
5. Error (expired): "This undo link has expired. The transfer was completed more than 24 hours ago. Contact the new owner to transfer back."
6. Error (already undone): "This transfer has already been reversed."
7. Error (invalid token): "This link is invalid. It may have been copied incorrectly."

**Loading state** while fetching transfer details (to show org name): skeleton card with `animate-pulse` placeholder text.

#### 4. Deprecate Team Page Transfer Flow
**File**: `apps/web/src/app/(dashboard)/team/page.tsx`
**Changes**: The Team page (`/team`) already has a working `handleTransferClick` flow using `ConfirmationModal` that calls `apiClient.transferOwnership()`. This creates a **duplicate, inconsistent transfer UX** — the Team page version has no undo awareness, no type-to-confirm, no consequences list, and no Stripe billing warning. After this implementation:
- Remove the "Transfer ownership" option from the `MemberRow` kebab menu on the Team page
- Replace with a link/redirect to `Settings > Danger Zone` for the transfer flow: "To transfer ownership, go to Settings > Danger Zone."
- This ensures a single, canonical transfer experience with all safety features

Also remove the dead file `apps/web/src/components/settings/team-tab.tsx` (never imported anywhere — confirmed orphan from before Team moved to its own route).

#### 5. Concurrent Transfer Prevention
The "Transfer Ownership" button and the dialog "Transfer Ownership" confirm button both use `confirming` state to disable on click. The backend's atomic transaction naturally prevents race conditions. The UI disables the button immediately on click and re-enables only on error.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Dialog renders step 1 with admin list when admins exist
- Dialog renders no-admins empty state when no admins
- Step 2 shows correct role swap visualization
- Confirm button disabled until slug matches
- Stripe past-due warning appears when payment status is not active
- Undo page handles success, expired, and already-undone states

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] Component tests pass
- [ ] No accessibility lint warnings

#### Manual Verification
- [ ] Full transfer flow works end-to-end in browser
- [ ] No-admins state shows correctly for solo orgs
- [ ] Step transitions animate smoothly
- [ ] Crown animation works between steps
- [ ] Dialog cannot be closed during processing
- [ ] Success state refreshes session data (old owner sees admin role)
- [ ] Undo page works from email link
- [ ] Mobile responsive: dialog fills screen, touch targets are 44px+

---

## Phase 5: Export Backend — BullMQ Processor, R2 Streaming, Rate Limiting

### Overview
Build the async data export pipeline: API endpoint to request exports, BullMQ processor to generate ZIP archives, R2 upload, progress tracking via database polling, rate limiting, and automatic expiry.

### Implementation

#### 1. Export Service
**File**: `apps/api/src/modules/export/export.service.ts` (new)

**Prerequisites**: Install dependencies:
```bash
pnpm --filter @tinyops/api add archiver @types/archiver @aws-sdk/lib-storage
```

```typescript
@Injectable()
export class ExportService {
  constructor(
    @InjectQueue('data-export') private readonly exportQueue: Queue,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}
  // NOTE: Do NOT inject EmailQueueService directly. Use NotificationsService.notify()
  // with emailTemplateId for all email delivery. EmailQueueService is an internal
  // implementation detail of the notifications subsystem — using it directly bypasses
  // notification preferences, quiet hours, suppression, and bounce detection.

  async requestExport(orgId: string, userId: string, includes: string[]): Promise<{
    exportId: string;
    status: string;
  }> {
    // 1. Check rate limit: query dataExports for orgId where
    //    createdAt > now - 24h AND status NOT IN ('failed', 'expired')
    //    If found, throw 429 with nextAvailableAt timestamp
    // 2. Validate includes array (must be subset of VALID_INCLUDES)
    // 3. Insert dataExports record with status='pending'
    // 4. Queue BullMQ job with { exportId, orgId, includes }
    // 5. Return { exportId, status: 'pending' }
  }

  async getExportStatus(orgId: string, exportId: string): Promise<{
    status: string;
    progress: number;
    currentStep: string | null;
    fileName: string | null;
    fileSize: number | null;
    expiresAt: string | null;
    error: string | null;
  }> {
    // Query dataExports by id + orgId
    // Return current status fields
  }

  async getDownloadUrl(orgId: string, exportId: string): Promise<{
    url: string;
    fileName: string;
    expiresAt: string;
  }> {
    // 1. Lookup export record
    // 2. Validate: status === 'ready', expiresAt > now
    // 3. Generate signed download URL (1 hour TTL)
    // 4. Return URL, fileName, expiresAt
  }

  async getExportHistory(orgId: string): Promise<Array<{
    id: string;
    status: string;
    includes: string[];
    fileSize: number | null;
    fileName: string | null;
    expiresAt: string | null;
    createdAt: string;
    completedAt: string | null;
  }>> {
    // Query last 5 exports for orgId, ordered by createdAt desc
  }

  async getRateLimitInfo(orgId: string): Promise<{
    limited: boolean;
    nextAvailableAt: string | null;
  }> {
    // Check for non-failed exports in last 24h
  }

  async getExportPreview(orgId: string): Promise<Array<{
    key: string;
    label: string;
    count: number;
    estimatedSize: number;
  }>> {
    // Query counts for each data type:
    // rules, audit_events, executions, integrations, orgMembers, policies, approvals, settings
    // Estimate sizes based on row counts * average row size
  }
}

const VALID_INCLUDES = [
  'rules',
  'audit_logs',
  'executions',
  'team',
  'integrations',
  'settings',
  'policies',
  'approvals',
  'findings',
  'freeze_windows',
  'pack_settings',
  'webhook_deliveries',
] as const;
```

#### 2. Export Processor (BullMQ Worker)
**File**: `apps/api/src/modules/export/export.processor.ts` (new)

```typescript
@Processor('data-export', { concurrency: 1 })
export class ExportProcessor extends WorkerHost {
  async process(job: Job<{ exportId: string; orgId: string; includes: string[] }>): Promise<void> {
    // 0. Verify org still exists — if not, mark failed with "Organization no longer exists"
    // 1. Update export status to 'processing'
    // 2. Create archiver stream in ZIP mode:
    //    const archive = archiver('zip', { zlib: { level: 6 } });
    //    const passThrough = new PassThrough();
    //    archive.pipe(passThrough);
    // 3. Start streaming multipart upload via StorageService.uploadStream():
    //    const uploadPromise = this.storage.uploadStream(
    //      `exports/${orgId}/${exportId}.zip`, passThrough, 'application/zip'
    //    );
    //    (StorageService wraps @aws-sdk/lib-storage Upload internally — no direct S3Client access needed)
    // 4. For each included data type, in order:
    //    a. Update currentStep and progress in DB (with count: e.g., 'rules:24')
    //    b. Query data with LIMIT + OFFSET pagination (batch 1000 rows)
    //       Do NOT load entire tables into memory
    //    c. For small tables (<1000 rows: rules, team, integrations, settings):
    //       archive.append(JSON.stringify(data, null, 2), { name: 'rules/rules.json' })
    //    d. For large tables (executions, audit_logs — potentially 50K+ rows):
    //       Split into batch files to avoid buffering entire JSON in memory:
    //       archive.append(JSON.stringify(batch1), { name: 'executions/batch-001.json' })
    //       archive.append(JSON.stringify(batch2), { name: 'executions/batch-002.json' })
    //       NOTE: archive.append(string) buffers the ENTIRE string before compressing.
    //       The streaming approach only streams the compressed output — the INPUT is fully
    //       buffered per-file. Splitting large tables into batch files (1000 rows each)
    //       keeps per-file memory under ~2MB.
    // 5. Append manifest.json and README.txt to archive
    // 6. archive.finalize() — signals end of stream
    // 7. await upload.done() — waits for multipart upload completion
    // 8. Get file size from R2 via storage.getObjectSize()
    // 9. Update export record: status='ready', fileKey, fileSize, fileName, expiresAt=now+7d, completedAt
    // 10. Send notifications via NotificationsService.notify() with emailTemplateId: 'export-ready'
    //
    // On error:
    // a. Update export record: status='failed', error message
    // b. Abort multipart upload: call upload.abort() on the @aws-sdk/lib-storage Upload instance
    //    (available in v3.438+). Store the Upload reference so it's accessible in the catch block.
    //    If abort fails, orphaned multipart parts accumulate in R2 — configure R2 lifecycle rules
    //    to auto-delete incomplete multipart uploads after 24h as a safety net.
    // c. Send failure notification via NotificationsService.notify() with emailTemplateId: 'export-failed'
  }
}
```

**Why streaming, not in-memory**: Large orgs with 50K+ execution records could produce 100-500MB of JSON. Buffering the entire archive in memory would OOM the worker. The `archiver → PassThrough → Upload` pipeline streams data through without buffering the entire ZIP. This is the default approach, not a fallback for large orgs.

**Data collection functions** (private methods on the processor):

```typescript
private async collectRules(orgId: string): Promise<ExportData> {
  // Query rules table, EXCLUDE sensitive fields:
  //   webhookSecret, hmacSecret, previousWebhookSecret (secret values)
  // Include: name, description, yamlSource, parsedRule, enabled, mode,
  //   triggerType, triggerConfig, conditionConfig, actionConfig, createdAt, updatedAt
  // Return { fileName: 'rules/rules.json', data: [...] }
}

private async collectAuditLogs(orgId: string): Promise<ExportData> {
  // Query audit_events, join with users for actor names
  // Cap at 10,000 most recent (match existing exportAuditLog limit)
  // Return { fileName: 'audit-logs/events.json', data: [...] }
}

private async collectExecutions(orgId: string): Promise<ExportData> {
  // Query executions, last 90 days
  // Cap at 50,000 rows to prevent OOM
  // Return { fileName: 'executions/history.json', data: [...] }
}

private async collectTeam(orgId: string): Promise<ExportData> {
  // Query orgMembers + users (name, email, role, createdAt)
  // Exclude: passwordHash, githubId, sensitive fields
  // Return { fileName: 'team/members.json', data: [...] }
}

private async collectIntegrations(orgId: string): Promise<ExportData> {
  // Query integrations: provider, status, config, createdAt
  // EXCLUDE: credentials column entirely (encrypted data stays internal)
  // Return { fileName: 'integrations/integrations.json', data: [...] }
}

private async collectSettings(orgId: string): Promise<ExportData> {
  // Query organizations: name, slug, plan, timezone, approvalSettings,
  //   notificationPreferences, policyAlertConfig
  // EXCLUDE: stripeCustomerId, stripeSubscriptionId, policyWebhookSecret,
  //   previousPolicyWebhookSecret, ownerId (already in team export)
  // Return { fileName: 'settings/organization.json', data: {...} }
}

private async collectPolicies(orgId: string): Promise<ExportData> {
  // Query policies + policy_evaluations (last 90 days of evaluations)
  // Return { fileName: 'policies/policies.json', data: [...] }
}

private async collectApprovals(orgId: string): Promise<ExportData> {
  // Query approvals with all fields + join approval_responses for individual votes
  // Return { fileName: 'approvals/approvals.json', data: [...] }
}

private async collectFindings(orgId: string): Promise<ExportData> {
  // Query findings (PR health findings per org) — last 90 days
  // Return { fileName: 'findings/pr-health-findings.json', data: [...] }
}

private async collectFreezeWindows(orgId: string): Promise<ExportData> {
  // Query freeze_windows (deploy freeze windows per org)
  // Return { fileName: 'freeze-windows/freeze-windows.json', data: [...] }
}

private async collectPackSettings(orgId: string): Promise<ExportData> {
  // Query pack_settings (per-org rule pack configurations)
  // Return { fileName: 'pack-settings/pack-settings.json', data: [...] }
}

private async collectWebhookDeliveries(orgId: string): Promise<ExportData> {
  // Query webhook_deliveries via rules.orgId join — last 90 days
  // Return { fileName: 'webhook-deliveries/deliveries.json', data: [...] }
}
```

**Manifest and README generation:**

```typescript
private generateManifest(orgName: string, includes: string[], fileSizes: Record<string, number>): string {
  return JSON.stringify({
    version: '1.0',
    generatedAt: new Date().toISOString(),
    organization: orgName,
    includes,
    files: fileSizes,
    notes: {
      credentials: 'Integration credentials are excluded for security.',
      audit_logs: 'Limited to the 10,000 most recent events.',
      executions: 'Limited to the last 90 days (max 50,000 records).',
      policies: 'Policy evaluations limited to the last 90 days.',
    },
  }, null, 2);
}

private generateReadme(orgName: string): string {
  return `TinyOps Data Export — ${orgName}
Generated: ${new Date().toISOString()}

This archive contains your organization's data from TinyOps.

Contents:
- rules/rules.json — All rules with configurations
- audit-logs/events.json — Audit trail events (up to 10,000)
- executions/history.json — Rule execution history (last 90 days)
- team/members.json — Team members with roles
- integrations/integrations.json — Integration configs (no credentials)
- settings/organization.json — Organization settings
- policies/policies.json — Policies and evaluations (last 90 days)
- approvals/approvals.json — Approval workflow history
- manifest.json — Archive metadata

Notes:
- Integration credentials (API keys, tokens) are excluded for security.
- Open JSON files with any text editor or import into other tools.
- This format is designed for data portability and compliance. You can keep it as a
  backup, use it for auditing, or import specific files into spreadsheet or analytics tools.
- For questions, contact hello@tinyops.cc
`;
}
```

**Progress tracking:**

Each data type collection updates the `dataExports` record directly in the database:
- `progress`: weighted by estimated row count from the preview API, NOT equally divided. Use the `getExportPreview()` counts to compute weight per type: `typeWeight = typeCount / totalCount * 100`. This prevents the progress bar from jumping 50% instantly for "settings" (1 row) then stalling at "executions" (50K rows). If preview counts are unavailable, fall back to equal division.
- `currentStep`: e.g., 'rules:24', 'audit_logs:8412' — includes count after colon for frontend display

Frontend polls `GET /api/export/status` every 3 seconds.

#### 3. Export Controller
**File**: `apps/api/src/modules/export/export.controller.ts` (new)

```typescript
@Controller('api/export')
@UseGuards(JwtGuard, RoleFreshnessGuard, OrgGuard, RolesGuard)
export class ExportController {
  @Post('request')
  @Roles('owner', 'admin')
  async requestExport(
    @Req() req: AuthenticatedRequest,
    @Body() body: { includes: string[] },
  ): Promise<{ exportId: string; status: string }>

  @Get('status/:exportId')
  @Roles('owner', 'admin')
  async getStatus(
    @Req() req: AuthenticatedRequest,
    @Param('exportId') exportId: string,
  ): Promise<ExportStatusResponse>

  @Get('download/:exportId')
  @Roles('owner', 'admin')
  async getDownloadUrl(
    @Req() req: AuthenticatedRequest,
    @Param('exportId') exportId: string,
  ): Promise<{ url: string; fileName: string; expiresAt: string }>

  @Get('history')
  @Roles('owner', 'admin')
  async getHistory(
    @Req() req: AuthenticatedRequest,
  ): Promise<{ exports: ExportHistoryItem[] }>

  @Get('preview')
  @Roles('owner', 'admin')
  async getPreview(
    @Req() req: AuthenticatedRequest,
  ): Promise<{ items: ExportPreviewItem[] }>

  @Get('rate-limit')
  @Roles('owner', 'admin')
  async getRateLimit(
    @Req() req: AuthenticatedRequest,
  ): Promise<{ limited: boolean; nextAvailableAt: string | null }>

  @Post('cancel/:exportId')
  @Roles('owner', 'admin')
  async cancelExport(
    @Req() req: AuthenticatedRequest,
    @Param('exportId') exportId: string,
  ): Promise<{ success: boolean }>
  // Marks export as 'failed' with error "Cancelled by user"
  // Processor checks status before each data collection step and aborts early
}
```

#### 4. Export Module
**File**: `apps/api/src/modules/export/export.module.ts` (new)

```typescript
@Module({
  imports: [
    BullModule.registerQueue({
      name: 'data-export',
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 30000 },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 500 },
      },
    }),
    NotificationsModule,
    // StorageModule is @Global() — no explicit import needed
  ],
  controllers: [ExportController],
  providers: [ExportService, ExportProcessor],
})
export class ExportModule {}
```

**Important**: `BullModule.registerQueue()` goes HERE in the feature module, NOT in `app.module.ts`. This follows the established pattern (see `notifications.module.ts:22`, `deploy-safety.module.ts:13`).

#### 5. Register ExportModule in App Module
**File**: `apps/api/src/app.module.ts`
**Changes**: Add `ExportModule` to the `imports` array. Do NOT add `BullModule.registerQueue()` here — it's already in `ExportModule`.

#### 6. Shared Validation Schemas
**File**: `packages/shared/src/validation/export-schema.ts` (new)

```typescript
export const requestExportSchema = z.object({
  includes: z.array(
    z.enum(['rules', 'audit_logs', 'executions', 'team', 'integrations', 'settings', 'policies', 'approvals', 'findings', 'freeze_windows', 'pack_settings', 'webhook_deliveries'])
  ).min(1),
});
```

#### 7. API Client Methods
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add export methods.

```typescript
requestExport: (includes: string[]) =>
  request<{ exportId: string; status: string }>('/api/export/request', {
    method: 'POST',
    body: JSON.stringify({ includes }),
  }),

getExportStatus: (exportId: string) =>
  request<ExportStatusResponse>(`/api/export/status/${exportId}`),

getExportDownloadUrl: (exportId: string) =>
  request<{ url: string; fileName: string; expiresAt: string }>(`/api/export/download/${exportId}`),

getExportHistory: () =>
  request<{ exports: ExportHistoryItem[] }>('/api/export/history'),

getExportPreview: () =>
  request<{ items: ExportPreviewItem[] }>('/api/export/preview'),

getExportRateLimit: () =>
  request<{ limited: boolean; nextAvailableAt: string | null }>('/api/export/rate-limit'),

cancelExport: (exportId: string) =>
  request<{ success: boolean }>(`/api/export/cancel/${exportId}`, {
    method: 'POST',
  }),
```

#### 8. Expiry Cleanup (Cron)
**File**: `apps/api/src/modules/export/export-expiry.processor.ts` (new)

Use the `@Cron` decorator from `@nestjs/schedule` (matching the pattern in `approvals.service.ts`) — NOT a BullMQ processor. This is a lightweight DB cleanup task, not a job-queue worker. Create as an `@Injectable()` service with `@Cron('0 * * * *')` (every hour at minute 0) in `ExportModule`.

Handles three concerns:

1. **Expire completed exports**: Mark `data_exports` as 'expired' where `expiresAt < now AND status = 'ready'`. Delete the corresponding R2 objects.
2. **Recover stuck exports**: Mark as 'failed' with error "Export processing timed out" where `status IN ('pending', 'processing') AND createdAt < now - 60 minutes`. This handles server crashes mid-export. Configure BullMQ's worker options: `lockDuration: 1_800_000` (30 min) and `stalledInterval: 300_000` (5 min) — these must be high enough for large-org exports that may run 10-30+ minutes. The processor MUST call `job.updateProgress(progress)` between each data collection step to extend the lock automatically (BullMQ auto-extends on `updateProgress`). Without these calls, BullMQ declares the job stalled after `lockDuration` and retries it, causing two processors to run simultaneously on the same export (data corruption).
3. **Clean up orphans**: If the export's org no longer exists (org was deleted), delete the R2 file and mark as 'expired'.

Also send a failure notification for stuck exports so the user knows to retry.

### Tests (write alongside implementation — TDD)

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests
- `requestExport()` rejects when rate limited (returns 429 with nextAvailableAt)
- `requestExport()` validates includes array (rejects invalid types)
- `requestExport()` creates a pending export record and queues BullMQ job
- `getExportStatus()` returns correct fields for each status
- `getDownloadUrl()` generates signed URL for ready exports
- `getDownloadUrl()` rejects expired exports
- `getExportHistory()` returns last 5 exports ordered by date
- `getExportPreview()` returns counts and size estimates
- Rate limit check correctly identifies exports within 24h window
- Failed exports don't count against rate limit

#### Integration Tests
- Export processor generates valid ZIP with correct file structure
- Manifest.json contains accurate metadata
- README.txt is included
- Integration credentials are NOT included in export
- Sensitive org fields (Stripe IDs, webhook secrets) are NOT included
- Progress updates are written to DB during processing
- Email sent on completion
- In-app notification created on completion
- Failed export sends failure email
- Expiry cron marks old exports and deletes R2 files

### Success Criteria

#### Automated Verification
- [ ] All unit and integration tests pass
- [ ] TypeScript compiles
- [ ] BullMQ queue registered successfully

#### Manual Verification
- [ ] Export request → processing → ready flow works end-to-end
- [ ] ZIP archive opens correctly with expected file structure
- [ ] Signed download URL works and expires correctly
- [ ] Rate limit enforced (second request within 24h returns 429)
- [ ] Large org export completes without OOM (test with 10K+ audit events)

---

## Phase 6: Email Templates — Export & Transfer

### Overview
Create email templates for all export and transfer notification scenarios.

### Implementation

#### 1. Transfer Complete (Old Owner) Template
**File**: `packages/email/src/templates/transfer-complete-old-owner.tsx` (new)

- Subject: "Ownership of [Org Name] has been transferred"
- Body:
  - "You transferred ownership of [Org Name] to [New Owner Name]."
  - "You are now an admin."
  - "Changed your mind? You can undo this transfer within 24 hours."
  - [Undo Transfer] button (links to `/transfer-undo?token=[token]` — MUST match the page location outside `(dashboard)` layout)
  - "After 24 hours, this link will expire and the transfer will be permanent."
  - "If this wasn't you, contact us immediately at hello@tinyops.cc"
- Use `EmailLogo` component at top

#### 2. Transfer Complete (New Owner) Template
**File**: `packages/email/src/templates/transfer-complete-new-owner.tsx` (new)

- Subject: "You are now the owner of [Org Name] on TinyOps"
- Body:
  - "Congratulations! [Old Owner Name] has transferred ownership of [Org Name] to you."
  - "As the owner, you have full control of the organization:"
  - List: Manage billing, Add/remove members, Configure integrations, Transfer or delete the organization
  - "You are now responsible for the organization's billing."
  - [Go to Settings] button
  - "Questions? Contact hello@tinyops.cc"

#### 3. Transfer Undone Template
**File**: `packages/email/src/templates/transfer-undone.tsx` (new)

- Subject: "Ownership transfer of [Org Name] has been reversed"
- Body:
  - "The ownership transfer of [Org Name] has been reversed."
  - "[Old Owner Name] is the owner again."
  - "If this was unexpected, contact hello@tinyops.cc"

#### 4. Export Ready Template
**File**: `packages/email/src/templates/export-ready.tsx` (new)

- Subject: "Your TinyOps data export is ready"
- Body:
  - "Your data export for [Org Name] is ready to download."
  - File info: [fileName] ([fileSize])
  - [Download Export] button (links to settings page with `?export=[exportId]`)
  - "This link expires on [expiresAt date]."
  - "After expiry, you can request a new export from Settings."

#### 5. Export Failed Template
**File**: `packages/email/src/templates/export-failed.tsx` (new)

- Subject: "Your TinyOps data export could not be completed"
- Body:
  - "We encountered an issue while generating your data export for [Org Name]."
  - "This does not count against your daily export limit. You can try again."
  - [Go to Settings] button
  - "If this keeps happening, contact hello@tinyops.cc"

#### 6. Export Expiry Reminder Template
**File**: `packages/email/src/templates/export-expiry-reminder.tsx` (new)

- Subject: "Your TinyOps data export expires in 2 days"
- Body:
  - "Your data export for [Org Name] will expire on [expiresAt date]."
  - "Download it before it's deleted."
  - [Download Export] button (links to settings page with `?export=[exportId]`)
  - "After expiry, you can request a new export from Settings."

#### 7. Transfer Undo Reminder Template
**File**: `packages/email/src/templates/transfer-undo-reminder.tsx` (new)

- Subject: "Your ownership undo window expires in 2 hours"
- Body:
  - "You transferred ownership of [Org Name] to [New Owner Name] [time ago]."
  - "Your undo window expires in approximately 2 hours."
  - [Undo Transfer] button (links to undo page with token)
  - "After expiry, the transfer is permanent. [New Owner Name] can transfer back to you at any time."

#### 8. Register Templates
**File**: `packages/email/src/index.ts`
**Changes**: Add the 7 new templates to the registry.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Each template renders without errors with required props
- Templates include EmailLogo component
- Templates include unsubscribe link where applicable
- Transfer undo template includes the undo URL with token

### Success Criteria

#### Automated Verification
- [ ] Email package builds
- [ ] Template render tests pass

#### Manual Verification
- [ ] Preview each template in email dev server
- [ ] Undo link in transfer email is clickable and formatted correctly
- [ ] Download link in export ready email works

---

## Phase 7: Export Frontend — 6-State Card with Selection Dialog

### Overview
Replace the "Coming soon" badge on the Export card with a fully interactive 6-state component: idle, selection dialog, processing, ready, rate limited, and failed.

### Implementation

#### 1. Export Card Component
**File**: `apps/web/src/components/settings/export-card.tsx` (new)

**State machine:**
```typescript
type ExportCardState =
  | { status: 'idle' }
  | { status: 'selecting' }
  | { status: 'processing'; exportId: string; progress: number; currentStep: string | null }
  | { status: 'ready'; exportId: string; fileName: string; fileSize: number; expiresAt: string }
  | { status: 'rate-limited'; nextAvailableAt: string }
  | { status: 'failed'; error: string };
```

**On mount (priority sequence):**
1. Show loading skeleton: card shape with `bg-bg-raised animate-pulse` placeholder lines (icon, 2 text lines, button)
2. Call `getExportRateLimit()` and `getExportHistory()` in parallel
3. If a record exists with `status === 'processing'`, enter processing state with that `exportId` and begin polling immediately
4. If a record exists with `status === 'ready'` and `expiresAt > now`, show ready state
5. If rate-limited, show rate-limited state
6. Otherwise, show idle
7. Duration: typically <200ms but skeleton handles slow connections gracefully

**Idle state:**
- Same card structure as current (`rounded-xl border border-accent/20 bg-accent/[0.02] p-5`)
- Download icon, "Export Your Data" title
- Description: "Download a complete archive of your organization's data." (Short — detailed list is in the selection dialog)
- Metadata line: `text-2xs text-content-tertiary` "ZIP format. One export per 24 hours."
- `<Button variant="secondary" size="sm">Request Export</Button>`
- **Role gate**: Show export card to ALL roles (owner, admin, member). For members: disable button with `text-2xs` note "Ask an admin to export your organization's data." This communicates the feature exists without hitting a confusing 403.

**Selection dialog:**
- Opens on "Request Export" click. Uses existing `<Dialog>` component.
- **Loading state**: While `getExportPreview()` loads, show skeleton lines for each checkbox item. `aria-busy="true"` on dialog content.
- Dialog title: "Export Organization Data"
- Body: "Select what to include in your archive:"
- **Select All / Deselect All** toggle at top: checkbox with `[x] Select all` label. Shows indeterminate state when partial selection.
- Checkbox list wrapped in `<fieldset>` with `<legend className="sr-only">Select data to include in export</legend>`:
  - Use native `<input type="checkbox" id="export-{key}">` with `<label htmlFor="export-{key}">` — native checkboxes get keyboard support for free
  - Each item loaded from `getExportPreview()`:
    - `[x] Rules & configurations` — Your automation rules and their settings — [count] rules (~[size]KB)
    - `[x] Audit logs` — Activity history showing who did what — [count] events (~[size]KB)
    - `[x] Execution history (last 90 days)` — Records of when your rules ran — [count] records (~[size]KB)
    - `[x] Team members & roles` — Your team roster and permissions — [count] members (~[size]KB)
    - `[x] Integrations (no credentials)` — Connected services and their settings — [count] integrations (~[size]KB)
    - `[x] Organization settings` — Timezone, notification preferences, approval config (~[size]KB)
    - `[x] Policies & evaluations` — Compliance policies and their results — [count] policies (~[size]KB)
    - `[x] Approval history` — Approval requests and decisions — [count] approvals (~[size]KB)
  - **Mobile layout** (< 640px): counts wrap below label (`flex flex-wrap sm:flex-nowrap`), count in `<span className="text-content-tertiary text-2xs sm:ml-auto">`
- All checkboxes checked by default
- Estimated total with `aria-live="polite"` so changes are announced to screen readers
- **Security callout**: `text-2xs text-content-tertiary` with shield icon: "Integration credentials (API keys, tokens) are never included. Your export is encrypted at rest and automatically deleted after 7 days."
- "We'll notify you by email and in-app when your export is ready."
- Footer: Cancel (ghost) + "Generate Export" (primary, disabled if no checkboxes selected)
- **Confirmation friction** (rate-limited to 1/24h, so accidental clicks matter): After clicking "Generate Export", button text changes to "Confirm? Uses your daily export." for 3 seconds. If user doesn't click again within 3s, it reverts. Second click fires the request. This prevents accidental exports without adding a full confirmation dialog.

**Processing state:**
- Card border: `border-accent/30 bg-accent/[0.03]` with a 2px animated top border (CSS `background-size` shimmer animation)
- `Loader2 animate-spin` icon
- "Generating your export..." title
- **Requested by** line: "Requested by [Name] [time ago]" in `text-2xs text-content-tertiary` — important for multi-admin orgs where another admin may have triggered it
- Progress bar with percentage (`<Progress value={progress} showValue />`)
- **Elapsed time**: Show "Elapsed: [Xm Ys]" below progress bar, updates every second
- Rotating step label (with `AnimatePresence` fade): "Collecting 24 rules...", "Processing 8,412 audit events...", etc. Backend includes the count in `currentStep` field (format: `rules:24` — frontend parses count after colon).
- "We'll email you when it's ready. You can leave this page."
- **Cancel export**: `<Button variant="ghost" size="sm">Cancel</Button>` during processing. Calls a new `POST /api/export/cancel/:exportId` endpoint that marks the export as 'failed' with error "Cancelled by user". The processor checks for cancelled status before each data collection step and aborts early.
- **Live file manifest** (premium touch): Below the progress bar, show a monospace file tree that populates as steps complete:
  ```
  rules/
    rules.json ..................... done
  audit-logs/
    events.json ................... processing
  team/
    members.json .................. queued
  ```
  Each line fades in with staggered animation. Status uses colored dots: green for done, amber pulse for processing, gray for queued.
  **Mobile/Tablet** (< 768px): Hide the file manifest with `hidden md:block` — mobile and small tablet users rely on progress percentage and step label. The manifest's monospace dot leaders overflow on screens below 768px.
- **Stepped polling** (saves bandwidth):
  - 0-30s: poll every 2s (user is actively watching)
  - 30s-2min: poll every 5s
  - 2min+: poll every 10s
  - If `document.hidden` (tab not focused): pause polling entirely. Resume on tab focus with immediate poll.
- Continue polling even if null response (transient race at startup)
- Stop polling only on terminal states (ready, failed, expired)
- **Soft timeout UX**:
  - After 5 minutes: show amber info banner below progress: "This is taking longer than usual. We'll email you when it's ready."
  - After 15 minutes: change step label to "Still processing..." and continue at 10s polling

**Ready state:**
- Card border transitions to `border-status-success/20 bg-status-success/[0.02]`
- `CheckCircle2` icon in green
- "Your export is ready" title
- File info: `tinyops-[org-slug]-[date].zip ([size])` in monospace
- `<Button variant="primary" size="sm" leftIcon={<Download />}>Download Archive</Button>`
- "Link expires [date]"
- Download button: click → brief loading state → browser download via signed URL → "Downloaded" checkmark for 3s
- **Animation replay prevention**: Since `DangerTab` unmounts on tab switch (settings page uses conditional rendering), returning to the Danger tab remounts `ExportCard`. Track whether the "package arrived" animation has already played for the current export ID using a `useRef(Set)` or `sessionStorage` key. Skip the transition animation on subsequent mounts — render directly in ready state.
- **Download error handling**: If the signed URL fetch fails (ad blocker blocking R2 domain, network error): show inline error "Download failed. Try disabling your ad blocker, or use the link from your email."
- **"Package arrived" micro-interaction** (precise timing):
  1. Progress hits 100%: hold for 400ms
  2. Card contents fade out: `opacity 1 → 0` over 200ms with `ease-out`
  3. Progress bar slides up and fades: `y: 0 → -8, opacity: 1 → 0` over 200ms
  4. 100ms gap (empty card, feels like a breath)
  5. Ready content fades in: `opacity: 0 → 1, y: 8 → 0` over 300ms
  6. Download button: `scale: 0.92 → 1.0` with `{{ type: 'spring', bounce: 0.15, duration: 0.4 }}`
  7. Gradient shine: CSS keyframe on card, `background: linear-gradient(90deg, transparent, rgba(255,255,255,0.03), transparent)`, `background-size: 200% 100%`, animation `shine 1s ease-in-out forwards`

**Rate-limited state:**
- Card border: `border-line-subtle bg-bg-raised` with `opacity-80` on card content
- Clock icon
- Standard card with disabled button
- "Your organization has already exported today. Exports are limited to once per organization per 24 hours." (Note: rate limit is per-org, not per-user — if Admin A exports, Admin B cannot export for 24h either)
- "Next export available in [Xh Ym]"
- Updates every minute
- When under 5 minutes: switches to seconds (no pulse animation — simple countdown is sufficient; dramatic animations for "come back tomorrow" feel over-engineered)
- When timer reaches 0: card transitions to idle, button fades in with `opacity: 0 → 1` over 300ms

**Failed state:**
- `AlertTriangle` warning icon
- Card border: `border-status-warning/20 bg-status-warning/[0.02]`
- "Export failed" title
- "Something went wrong while generating your archive. This doesn't count against your daily limit."
- `<Button variant="secondary" size="sm">Try Again</Button>` — reopens selection dialog

#### 2. Export History Section
**File**: `apps/web/src/components/settings/export-history.tsx` (new)

Collapsible section within the export card area (NOT a separate section in the danger zone):
- Only visible if history is non-empty
- "Show history" link (`text-2xs text-accent cursor-pointer`) that expands/collapses the list
- Collapsed by default to keep the danger zone compact
- List of up to 5 past exports:
  - Status badge (ready/expired/failed) + filename + date + size + "Requested by [Name]"
  - "Download" link for ready exports (not expired)
  - "Expired" label for expired exports
  - "Download failed" for signed URL errors with "Try again" link
  - Compact layout: `text-xs text-content-tertiary`

#### 3. Update Danger Tab
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Changes**: Replace the export "Coming soon" card with `<ExportCard />` and `<ExportHistory />`.

#### 4. Auto-Download from Email Link
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Read `?export=[exportId]` from URL search params via `useSearchParams()` in the settings page component (which already uses `useTabSync` for `?tab=`). If `export` param is present, auto-switch to the Danger tab, auto-scroll to export card, and trigger the download flow. Pass `exportId` as a prop to `<ExportCard initialExportId={exportId} />`. **After download initiation, strip the `export` param from the URL** via `router.replace('/settings?tab=danger', { scroll: false })` to prevent re-triggering on page refresh.

#### 5. Toast Notifications
When a background export completes while the user is on a different page:
- Sonner toast: "Your data export is ready." with `[Download]` action button
- Integrates with existing in-app notification bell

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Export card renders idle state correctly
- Selection dialog shows all data types with counts from preview
- Processing state shows progress and current step
- Ready state shows download button and expiry date
- Rate-limited state shows countdown timer
- Failed state shows try-again button
- History section renders past exports
- Auto-download from URL param triggers download

### Success Criteria

#### Automated Verification
- [ ] TypeScript compiles
- [ ] Component tests pass
- [ ] No accessibility lint warnings

#### Manual Verification
- [ ] Full export flow works in browser: request → select → processing → download
- [ ] Live file manifest populates during processing
- [ ] "Package arrived" animation plays on completion
- [ ] Rate limit countdown displays and updates correctly
- [ ] Failed state shows correctly and try-again works
- [ ] Export history shows past exports
- [ ] Email link auto-downloads the export
- [ ] Mobile responsive: dialog fills viewport, checkboxes have touch targets

---

## Phase 8: Integration Testing, Edge Cases, and Polish

### Overview
End-to-end testing of both features, edge case handling, accessibility audit, and mobile responsiveness.

### Implementation

#### 1. Edge Case: Export While Org is Deleted
**File**: `apps/api/src/modules/export/export.processor.ts`
**Changes**: At the start of processing, verify the org still exists. If not, mark export as failed with "Organization no longer exists."

#### 2. Edge Case: Transfer Target Leaves Org
Already handled by backend validation (checks orgMembers at execution time), but add frontend handling:
- If the transfer API returns 404 ("Target member not found"), show: "This person is no longer an admin. Please select someone else." and return to step 1 with refreshed admin list.

#### 3. Edge Case: Session Refresh After Transfer
**File**: `apps/web/src/components/settings/transfer-ownership-dialog.tsx`
**Changes**: On success, refresh session via NextAuth `update()` method. Do NOT call `signOut()` — logging a user out immediately after a stressful destructive action feels like something broke. If `update()` is not available in the current NextAuth version, use `router.refresh()` to refetch server components and session data. The `RoleFreshnessGuard` already handles the backend side — write operations immediately see the new role, reads catch up within 5 minutes.

#### 4. Edge Case: Concurrent Export Requests
Already handled in Phase 1 via the `idx_data_exports_active_per_org` unique partial index. If a duplicate insert hits the constraint, the API should catch the DB error and return `429 "Export already in progress"`.

#### 4b. Edge Case: Browser Refresh During Transfer Processing
If the user force-refreshes during the transfer processing state, the backend transfer continues (it's an atomic DB transaction, not a long-running job). On page reload, the dialog is closed and the user sees the danger tab. The transfer will have completed, and the user's next API call will trigger `RoleFreshnessGuard` to detect the new role. Show a toast on page load if the user's role changed since last render.

#### 4c. Edge Case: New Owner Cannot Decline
Transfer is immediate — the new owner is not asked to accept. This is a deliberate design decision (matches GitHub, Vercel, and most SaaS products). The plan explicitly acknowledges this: the new owner can always transfer back. Document this in the consequences list: "This transfer is immediate. [Name] does not need to accept."

#### 4d. Edge Case: Transfer Undo Reminder Email
Send a reminder email to the old owner at hour 22 (2 hours before expiry): "Your undo window for [Org Name] expires in 2 hours." Uses a delayed BullMQ job queued at transfer time with `delay: 22 * 60 * 60 * 1000`. If the transfer was already undone, the job checks `ownershipTransfers.status` and skips sending.

#### 4e. Edge Case: Export Download Expiry Reminder Email
Send a reminder email at day 5 of the 7-day window: "Your data export download link expires in 2 days." Uses a delayed BullMQ job queued at export completion with `delay: 5 * 24 * 60 * 60 * 1000`. If the export was already downloaded or expired, skip sending.

#### 5. Edge Case: Export Download Link Expired
When `getDownloadUrl()` returns a 410 (Gone) or the export status is 'expired':
- Show: "This export has expired. Request a new export." with the "Request Export" button visible.

#### 6. Mobile Responsive Audit
For both dialogs:
- Verify dialogs use existing mobile-responsive Dialog component (`max-sm:max-w-none max-sm:max-h-[90vh]`)
- Admin radio items: minimum height 56px (44px touch + padding)
- Transfer role swap visualization on mobile (< 640px): change from horizontal arrow layout to vertical cards:
  ```
  ┌──────────────────────┐
  │ [avatar]  You        │
  │           Owner → Admin │
  ├──────────────────────┤
  │ [avatar]  Jane       │
  │           Admin → Owner │
  └──────────────────────┘
  ```
  Use `flex-col` on the role transition part below `sm:` breakpoint. Minimum card padding: `p-3 sm:p-4`.
- Export checkbox items: counts wrap below label on mobile (`flex flex-wrap sm:flex-nowrap`)
- Export file manifest: hidden below 768px (`hidden md:block`) — mobile and small tablet users rely on progress % and step label
- Type-to-confirm input: `text-base` on mobile (prevents iOS zoom)
- Export ZIP > 50MB: Show warning on mobile "This is a large export ([size]). We recommend downloading on desktop." with `text-2xs text-status-warning`

#### 7. Accessibility Audit Checklist
- [ ] Transfer dialog: `role="alertdialog"` with `aria-labelledby="transfer-title"` and `aria-describedby="transfer-desc"` on DialogContent
- [ ] Admin radio group: `role="radiogroup"` with `aria-label="Select new owner"`, items: `role="radio"` + `aria-checked`
- [ ] Arrow keys navigate radio options, Enter/Space selects
- [ ] Export checkbox group: `<fieldset>` with `<legend className="sr-only">Select data to include in export</legend>` — use native `<input type="checkbox">` with `<label htmlFor>`
- [ ] Export estimated total: `aria-live="polite"` region for dynamic updates
- [ ] Processing states: `aria-busy="true"` + `<span aria-live="assertive">` for status text
- [ ] Type-to-confirm: `aria-describedby` pointing to instruction text, `aria-invalid` when input is wrong
- [ ] Both dialogs use existing `<Dialog>` component (handles focus trapping and body scroll lock)
- [ ] Focus returns to trigger button on dialog close
- [ ] All animations respect `prefers-reduced-motion` via `useReducedMotion()` — fallback to opacity-only transitions
- [ ] Danger-solid button passes 4.5:1 contrast ratio (test specific `status-danger` value)
- [ ] All interactive elements have visible focus indicators
- [ ] Mobile: all touch targets minimum 44px, type-to-confirm uses `text-base` (prevents iOS zoom)

#### 8. Org Deletion + Export Cleanup
**File**: `apps/api/src/modules/export/export.service.ts`
**Changes**: Add method to clean up R2 files when an org is deleted (if org deletion is ever implemented). For now, the database CASCADE DELETE handles the records; R2 files are cleaned by the daily expiry cron.

### Tests (write alongside implementation — TDD)

#### Integration Tests
- Full transfer + undo cycle end-to-end
- Full export request → process → download cycle end-to-end
- Rate limit enforcement across multiple requests
- Concurrent export prevention
- Export continues correctly after page refresh (polling resumes)
- Transfer dialog handles stale admin list gracefully

### Success Criteria

#### Automated Verification
- [ ] All tests pass
- [ ] TypeScript compiles across all packages
- [ ] No linting errors
- [ ] Accessibility lint passes

#### Manual Verification
- [ ] Transfer flow: happy path, no-admins, wrong slug, processing, success, undo
- [ ] Export flow: happy path, all types, subset, processing (wait), download, rate limit, failure
- [ ] Mobile: both dialogs work on 375px viewport
- [ ] Keyboard: full flows completable via keyboard only
- [ ] Screen reader: NVDA/VoiceOver can navigate both flows
- [ ] Animation: flows work with prefers-reduced-motion enabled
- [ ] Email: all 7 templates render correctly in Gmail, Outlook, Apple Mail

---

## Testing Strategy

Tests are NOT a trailing section — they are integrated into each phase above. The preferred approach is TDD:

- **Phase 1**: Schema validation tests
- **Phase 3**: Transfer service unit tests (undo, notifications, cache clearing)
- **Phase 5**: Export service + processor tests (rate limiting, ZIP generation, progress tracking)
- **Phase 7**: Component tests (state machine, dialog interactions)
- **Phase 8**: Integration tests (end-to-end flows, edge cases)

Use the `manage-tests` skill (planning mode) when specifying tests for each phase.

## Performance Considerations

- **Export streaming**: ZIP archives are built using `archiver` piped through a `PassThrough` stream to `@aws-sdk/lib-storage Upload` (S3 multipart). Data is never fully buffered in memory — each data type is queried in batches (1000 rows), serialized to JSON, and appended to the archive stream. This handles arbitrarily large orgs without OOM.
- **Database queries during export**: Use LIMIT/OFFSET pagination in batches of 1000 rows. Drizzle ORM does not support native streaming cursors, so batch pagination is the correct approach. Each batch is serialized and appended to the archive immediately.
- **Polling frequency**: Stepped polling to balance responsiveness and bandwidth: 2s for first 30s, 5s for 30s-2min, 10s for 2min+. Pause when tab is hidden (`document.hidden`), resume on focus.
- **Export preview caching**: `getExportPreview()` returns row counts that change infrequently. Cache on the frontend with `staleTime: 60_000` (1 minute) if using React Query, or a simple `useRef` cache in vanilla React.
- **R2 signed URLs**: Generate with 1-hour TTL for downloads (not 7 days — the export record controls the 7-day window; the URL is regenerated on each download click).
- **R2 bucket security**: Ensure the R2 bucket policy denies `ListBucket` publicly. Presigned URLs expose the R2 endpoint and bucket name, which is acceptable (standard S3 pattern used by the existing avatar upload flow).
- **RoleFreshnessGuard cache**: 5-minute TTL means the old owner might see stale "Owner" badge on read requests for up to 5 minutes after transfer. This is acceptable — write operations immediately see the correct role. The `clearMembershipCache()` function only clears the local instance cache; in multi-process deployments, other instances rely on TTL expiry.

## Migration Notes

- Migration 0032 adds two new tables; no existing data is affected
- The migration is additive-only (CREATE TABLE, CREATE INDEX) — no ALTER TABLE
- Rollback: `DROP TABLE data_exports; DROP TABLE ownership_transfers;` if needed
- Generate migration: `pnpm --filter @tinyops/db drizzle-kit generate`
- Apply migration: read `DATABASE_URL` from `apps/api/.env.local`, pass inline to `pnpm --filter @tinyops/db db:migrate`

## References

- Original issue: GitHub issue #234
- Previous implementation: `docs/projects/danger-zone-ux-fixes/implementation-plan.md` (issue #229)
- Transfer backend: `apps/api/src/modules/team/team.service.ts:415-465`
- BullMQ processor pattern: `apps/api/src/modules/notifications/email.processor.ts`
- Storage service: `apps/api/src/common/services/storage.service.ts`
- Email template registry: `packages/email/src/index.ts`
- Notification service: `apps/api/src/modules/notifications/notifications.service.ts`
- Confirmation modal: `apps/web/src/components/ui/confirmation-modal.tsx`
- Role freshness guard: `apps/api/src/modules/auth/guards/role-freshness.guard.ts`
- Shared validation: `packages/shared/src/validation/team-schema.ts`
- Privacy policy page: `apps/web/src/app/(marketing)/privacy/privacy-content.tsx` — Update FAQ section 16 ("Can I export all my data?") to reference the self-service export instead of email-only. Also update the Team page (`apps/web/src/app/(dashboard)/team/page.tsx`) to remove the duplicate transfer flow.
