## AI Context Summary

- **Purpose**: Fix GDPR Art. 17 gap by adding R2 storage cleanup to the deletion purge processor, plus org-deletion-complete email
- **Use When**: Implementing issue #365 (R2 storage objects not cleaned up during org/user purge)
- **Key Components**: DeletionPurgeProcessor, StorageService, org-deletion-complete email template, deletion-purge tests
- **Critical Dependencies**: StorageModule (Global), EmailQueueService, existing export-expiry.service.ts pattern
- **Common Patterns**: try/catch per-object deletion (continue on failure), listObjects + deleteObject loop, error-level logging
- **Related Files**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`, `apps/api/src/common/services/storage.service.ts`, `apps/api/src/modules/export/export-expiry.service.ts`

# R2 Storage Cleanup on Deletion Purge (Issue #365)

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 1 (backend tests for purge processor)

## Overview

The deletion purge processor (`deletion-purge.processor.ts`) deletes DB records when orgs/users are purged after the 30-day grace period, but leaves Cloudflare R2 objects (avatars, data exports) orphaned. This violates GDPR Article 17 (right to erasure). We also need an `org-deletion-complete` email template so org owners receive a GDPR compliance receipt after purge completes.

## Current State Analysis

### What Already Exists (No Changes Needed):
- **30-day grace period**: `organizations.deletionScheduledFor` set 30 days out on initiation (`organizations.service.ts:192`)
- **Typed confirmation dialog**: Multi-step modal with slug confirmation (`delete-organization-modal.tsx`)
- **Pending deletion banner**: Progress card with days remaining + cancel button (`deletion-pending-card.tsx`)
- **Cancel flow**: Full cancel endpoint + UI + emails (`cancelOrgDeletion`, `cancelAccountDeletion`)
- **Data export before deletion**: Export tab accessible during grace period (`danger-tab.tsx`)
- **Org deletion initiated email**: Sent to all members on initiation (`org-deletion-initiated.tsx`)
- **Account deletion complete email**: Sent after user purge (`account-deletion-complete.tsx`)
- **StorageService**: Global module with `listObjects(prefix)` and `deleteObject(key)` (`storage.service.ts:60-86`)

### What's Missing (This Implementation):
1. R2 object cleanup in `purgeOrganization()` (avatars + exports)
2. `org-deletion-complete` email template (GDPR receipt for org deletion)
3. Sending the org-deletion-complete email after successful purge
4. Structured logging of deleted storage objects for audit trail
5. Retry awareness (error logging enables manual re-runs via dead-letter inspection)
6. "Uploaded files and data exports" listed in the deletion modal's consequences

**Note on user avatars**: User avatars are stored as external URLs (e.g. GitHub avatar), NOT in R2. Only org avatars use R2 (`avatars/{orgId}/...`). No user R2 cleanup is needed. The existing `avatar-cleanup.worker.ts` also only cross-references `organizations.avatarUrl`, confirming avatars are org-scoped.

### Key Discoveries:
- `StorageModule` is `@Global()` — no import needed in `DeletionModule` (`storage.module.ts:4`)
- `StorageService.listObjects(prefix)` handles pagination via ContinuationToken (`storage.service.ts:68-86`)
- Avatar key format: `avatars/{orgId}/{timestamp}.{ext}` — regex at `storage.service.ts:15`
- Export key format: `exports/{orgId}/{exportId}.zip` — regex at `storage.service.ts:135`
- Pattern to follow: `export-expiry.service.ts:43-53` — loop with per-object try/catch
- Test at line 481 explicitly documents this gap: "does NOT cascade to R2 storage objects"
- The processor already has `EmailQueueService` injected for sending completion emails
- User purge already sends `account-deletion-complete` email (`deletion-purge.processor.ts:130-136`)

## What We're NOT Doing

- Changing the deletion confirmation UI (already comprehensive)
- Adding a grace period (already exists — 30 days)
- Adding cancel functionality (already exists)
- Adding data export (already exists)
- Adding batch `deleteObjects` (current per-object approach is correct at this scale)
- Adding a separate retry queue (the BullMQ job itself handles retries; error logging enables ops intervention)
- Modifying the scheduler (daily 4 AM UTC cron is appropriate)
- Adding admin audit trail UI (the structured logs serve as audit trail; UI is out of scope)
- Cleaning user R2 objects during user purge (no user-specific R2 objects exist; avatars are org-scoped)
- Sending deletion-complete to non-owner team members (follow-up issue; initiation email already goes to all members)
- Adding a "7 days remaining" reminder email (follow-up issue; out of scope for the GDPR fix)

## Implementation Approach

Minimal, surgical changes following the proven `export-expiry.service.ts` pattern:
1. Update the org query to join `users` table (captures owner email/name before deletion)
2. Inject `StorageService` into the processor
3. Make `purgeOrganization` return a boolean indicating whether purge actually executed (handles early-return race condition)
4. After each confirmed DB purge, list + delete R2 objects by prefix (org-scoped only; no user R2 objects exist)
5. Wrap each deletion in try/catch with error-level logging (never fail the purge due to R2)
6. Create and send `org-deletion-complete` email (mirrors existing `account-deletion-complete`)
7. Update the test mock chain and verify StorageService is called
8. Add "uploaded files and data exports" to the frontend modal consequences

**Redundancy note**: The existing `avatar-cleanup.worker.ts` already handles orphaned avatars on a daily schedule. After org deletion, the org's avatarUrl reference disappears, so the worker would clean it within 24h as a safety net. Our purge cleanup provides immediate GDPR-compliant deletion.

---

## Phase 1: Backend R2 Cleanup in Purge Processor

### Overview
Update the org query to capture owner info via join, inject StorageService, add storage cleanup to `purgeOrganization()` (org-scoped only), handle the early-return race condition, and add structured audit logging.

### Implementation:

#### 1. Update DeletionModule to Inject StorageService
**File**: `apps/api/src/modules/deletion/deletion.module.ts`
**Changes**: No change needed — StorageModule is `@Global()`, so StorageService is already available for injection.

#### 2. Update DeletionPurgeProcessor
**File**: `apps/api/src/modules/deletion/deletion-purge.processor.ts`
**Changes**: 
- Inject `StorageService` via constructor
- Update the org query to `leftJoin` users table for owner email/name
- Change `purgeOrganization()` to return a `boolean` indicating whether purge executed (to handle early-return when org was concurrently cancelled)
- Add `cleanupOrgStorage(orgId)` private method (org-scoped only — no user R2 objects exist)
- Call cleanup + email ONLY when `purgeOrganization` returns `true`
- Add `PurgeResult.storageObjectsDeleted` and `storageErrors` counters
- Add `.limit(100)` to both org and user queries (QR-002 compliance)

```typescript
import { StorageService } from '../../common/services/storage.service';

// Updated interface
interface PurgeResult {
  orgsDeleted: number;
  usersDeleted: number;
  storageObjectsDeleted: number;
  storageErrors: number;
  errors: Array<{ type: string; id: string; error: string }>;
}

// Updated constructor
constructor(
  private readonly emailQueue: EmailQueueService,
  private readonly storage: StorageService,
) {
  super();
}
```

#### 3. Update the org query to join users (captures owner email before deletion)

The current query uses bare `.select()`. We need to add a `leftJoin` on users to capture the owner's email and name. The result shape from Drizzle's bare `.select()` with `.leftJoin()` is `{ organizations: OrgRow; users: UserRow | null }`.

```typescript
// Updated org query in process()
const expiredOrgs = await db
  .select()
  .from(organizations)
  .leftJoin(users, eq(organizations.ownerId, users.id))
  .where(and(
    eq(organizations.deletionStatus, 'pending_deletion'),
    lte(organizations.deletionScheduledFor, now),
  ))
  .limit(100);

// Each row is { organizations: {...}, users: {...} | null }
for (const row of expiredOrgs) {
  const org = row.organizations;
  const ownerEmail = row.users?.email;
  const ownerName = row.users?.name;
  try {
    const purged = await this.purgeOrganization(org);
    if (purged) {
      results.orgsDeleted++;
      const storageResult = await this.cleanupOrgStorage(org.id);
      results.storageObjectsDeleted += storageResult.deleted;
      results.storageErrors += storageResult.errors;
      try {
        await this.sendOrgDeletionCompleteEmail(org, ownerEmail, ownerName);
      } catch (emailErr) {
        log.error({ orgId: org.id, err: emailErr }, 'Failed to queue org deletion receipt email');
      }
      log.info({ orgId: org.id, orgName: org.name }, 'Organization purged');
    }
  } catch (err) {
    // ... existing error handling
  }
}
```

Similarly, add `.limit(100)` to the user query (no join needed — no user R2 objects exist):
```typescript
const expiredUsers = await db
  .select()
  .from(users)
  .where(and(
    eq(users.deletionStatus, 'pending_deletion'),
    lte(users.deletionScheduledFor, now),
  ))
  .limit(100);
```

#### 4. Update purgeOrganization to return boolean

The current method returns `void`. The early-return inside the transaction (when org is concurrently cancelled) means the DB transaction commits without actually deleting. We need to signal this to the caller so storage cleanup and email are NOT sent for a cancelled org.

```typescript
private async purgeOrganization(org: typeof organizations.$inferSelect): Promise<boolean> {
  const db = getDb();
  let purged = false;

  await db.transaction(async (tx) => {
    const [locked] = await tx.execute(
      sql`SELECT deletion_status FROM organizations WHERE id = ${org.id} FOR UPDATE LIMIT 1`,
    );

    if (!locked || locked.deletion_status !== 'pending_deletion') {
      log.info({ orgId: org.id }, 'Org no longer pending deletion — skipping purge');
      return; // purged remains false
    }

    await tx.delete(failedAuditEvents).where(eq(failedAuditEvents.orgId, org.id));

    await tx.update(deletionRequests).set({
      status: 'completed',
      completedAt: new Date(),
    }).where(and(
      eq(deletionRequests.entityId, org.id),
      eq(deletionRequests.entityType, 'organization'),
      eq(deletionRequests.status, 'pending'),
    ));

    await tx.delete(organizations).where(eq(organizations.id, org.id));
    purged = true;
  });

  return purged;
}
```

#### 5. Add cleanupOrgStorage method

Only cleans org-scoped prefixes (avatars + exports). No user cleanup needed.

```typescript
private async cleanupOrgStorage(orgId: string): Promise<{ deleted: number; errors: number }> {
  if (!this.storage.isConfigured()) {
    return { deleted: 0, errors: 0 };
  }

  const prefixes = [`avatars/${orgId}/`, `exports/${orgId}/`];
  let totalDeleted = 0;
  let totalErrors = 0;

  for (const prefix of prefixes) {
    let prefixDeleted = 0;
    let prefixErrors = 0;
    try {
      const keys = await this.storage.listObjects(prefix);
      for (const key of keys) {
        try {
          await this.storage.deleteObject(key);
          prefixDeleted++;
        } catch (err) {
          prefixErrors++;
          log.error({ key, orgId, err }, 'Failed to delete storage object');
        }
      }
      if (keys.length > 0) {
        log.info(
          { prefix, attempted: keys.length, succeeded: prefixDeleted, failed: prefixErrors, orgId },
          'Storage cleanup completed for prefix',
        );
      }
    } catch (err) {
      prefixErrors++;
      log.error({ prefix, orgId, err }, 'Failed to list storage objects');
    }
    totalDeleted += prefixDeleted;
    totalErrors += prefixErrors;
  }

  return { deleted: totalDeleted, errors: totalErrors };
}
```

#### 6. Add sendOrgDeletionCompleteEmail helper

Captures email-sending logic with defensive null check on owner email.

```typescript
private async sendOrgDeletionCompleteEmail(
  org: typeof organizations.$inferSelect,
  ownerEmail: string | null | undefined,
  ownerName: string | null | undefined,
): Promise<void> {
  // ownerEmail comes from the leftJoin on users table.
  // org.deletionRequestedBy is a UUID (not an email) — cannot be used as fallback.
  // Owner user is never deleted during org purge (orgs purge first), so ownerEmail
  // is always populated in practice.
  const recipientEmail = ownerEmail ?? null;

  if (!recipientEmail) {
    log.warn({ orgId: org.id }, 'No email address found for org deletion receipt — skipping');
    return;
  }

  const requestDate = org.deletionRequestedAt
    ? new Date(org.deletionRequestedAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
    : 'Unknown';
  const completionDate = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  await this.emailQueue.queueEmail({
    to: recipientEmail,
    subject: `"${org.name}" has been permanently deleted`,
    templateId: 'org-deletion-complete',
    data: {
      orgName: org.name,
      recipientName: ownerName ?? 'there',
      requestDate,
      completionDate,
      referenceId: `DEL-${org.id.slice(0, 8)}`,
      appUrl: appConfig.frontendUrl,
    },
    notificationId: null,
  });
}
```

**Defensive recipient resolution**: The `leftJoin` provides `ownerEmail` in the happy path (owner still exists). If null (owner already purged in same batch — impossible since orgs purge before users in the same job), log a warning and skip. This null case cannot occur in normal operation.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
Update `apps/api/src/modules/deletion/deletion-purge.processor.test.ts`:

**Test mock chain fix**: Add `leftJoin` to the chain proxy (currently only has `innerJoin`):
```typescript
// In the mock setup (around line 43), add:
chain.leftJoin = terminalOrChain;
```

**Update constructor instantiation** (around line 132):
```typescript
processor = new mod.DeletionPurgeProcessor(mockEmailQueue as never, mockStorage as never);
```

Where `mockStorage` is:
```typescript
const mockStorage = {
  isConfigured: vi.fn().mockReturnValue(true),
  listObjects: vi.fn().mockResolvedValue([]),
  deleteObject: vi.fn().mockResolvedValue(undefined),
};
```

**Test cases:**
- **Replace line 481 test**: Verify StorageService IS called after successful purge
- `purgeOrganization returns true when purge executes`
- `purgeOrganization returns false when org is no longer pending (concurrent cancel)`
- `storage cleanup only runs when purgeOrganization returns true`
- `cleanupOrgStorage calls listObjects for avatars/{orgId}/ and exports/{orgId}/`
- `cleanupOrgStorage calls deleteObject for each listed key`
- `cleanupOrgStorage continues if listObjects throws`
- `cleanupOrgStorage continues if deleteObject throws for one key`
- `cleanupOrgStorage skips entirely if storage not configured`
- `PurgeResult includes storageObjectsDeleted and storageErrors counts`
- `org query includes .limit(100)`
- `user query includes .limit(100)`
- `log message reports attempted/succeeded/failed counts (not just total)`

### Success Criteria:

#### Automated Verification:
- [x] All existing deletion-purge tests still pass (with mock chain updates)
- [x] New storage cleanup tests pass
- [x] TypeScript compiles without errors
- [x] Linting passes

#### Manual Verification:
- [x] With storage configured: purging an org deletes avatars + exports from R2
- [x] With storage not configured: purge completes without error (graceful skip)
- [x] R2 failure does not prevent DB deletion from succeeding
- [x] Concurrent cancel during purge does NOT trigger storage cleanup or email

---

## Phase 2: Org-Deletion-Complete Email Template

### Overview
Create the `org-deletion-complete` email template (mirrors `account-deletion-complete`) and register it in the email package. Email sending logic is already handled in Phase 1's `sendOrgDeletionCompleteEmail` helper.

### Implementation:

#### 1. Create Email Template
**File**: `packages/email/src/templates/org-deletion-complete.tsx`
**Changes**: New file modeled on `account-deletion-complete.tsx`

Key design decisions from reviews:
- Use `status="info"` (not "success") — factual tone, not celebratory for destructive action
- Replace "external storage" with plain language ("from our systems")
- Include a deletion reference ID for GDPR compliance evidence
- Use "Create New Organization" CTA (more actionable than generic "Visit TinyOps")
- Itemized list of what was deleted matches what is actually cleaned up

```tsx
import { Text } from '@react-email/components';
import { Layout } from '../components/layout';
import { StatusIndicator } from '../components/status-indicator';
import { AlertBox } from '../components/alert-box';
import { CtaButton } from '../components/cta-button';
import { text } from '../components/styles';

export interface OrgDeletionCompleteProps {
  orgName: string;
  recipientName: string;
  requestDate: string;
  completionDate: string;
  referenceId: string;
  appUrl: string;
}

export function OrgDeletionComplete({
  orgName,
  recipientName,
  requestDate,
  completionDate,
  referenceId,
  appUrl,
}: OrgDeletionCompleteProps) {
  return (
    <Layout
      preview={`"${orgName}" has been permanently deleted.`}
      category="organization"
    >
      <StatusIndicator status="info" label="Deletion complete" />

      <Text style={text.h1}>Organization deleted</Text>

      <Text style={text.body}>
        Hey {recipientName}, the organization &ldquo;{orgName}&rdquo; has been
        permanently deleted as requested on {requestDate}. The deletion was
        completed on {completionDate}.
      </Text>

      <AlertBox severity="info" title="What was removed">
        All organization data has been permanently erased from our systems,
        including team settings, integrations, rules, policies, audit logs,
        uploaded files (avatars), and data exports. This was performed in
        accordance with GDPR Article 17 (Right to Erasure).
      </AlertBox>

      <Text style={text.body}>
        Your personal TinyOps account is not affected. You can create a new
        organization at any time.
      </Text>

      <CtaButton href={`${appUrl}/onboarding`} variant="secondary">
        Create New Organization
      </CtaButton>

      <Text style={text.caption}>
        This email serves as your GDPR compliance receipt confirming permanent
        data erasure. Reference: {referenceId}
      </Text>
    </Layout>
  );
}

OrgDeletionComplete.PreviewProps = {
  orgName: 'Acme Corp',
  recipientName: 'Emmanuel',
  requestDate: 'May 4, 2026',
  completionDate: 'June 3, 2026',
  referenceId: 'DEL-a1b2c3d4',
  appUrl: 'https://tinyops.cc',
} satisfies OrgDeletionCompleteProps;

export default OrgDeletionComplete;
```

#### 2. Register Template in Email Package
**File**: `packages/email/src/index.ts`
**Changes**: 
- Add import: `import { OrgDeletionComplete } from './templates/org-deletion-complete';`
- Add to named exports
- Add type export: `export type { OrgDeletionCompleteProps } from './templates/org-deletion-complete';`
- Add to template registry: `'org-deletion-complete': { component: OrgDeletionComplete, from: 'transactional' },`

#### 3. referenceId generation (already included in Phase 1)

The `referenceId` uses the org's UUID prefix for traceability: `DEL-{first 8 chars of org.id}`. This is already included in the Phase 1 `sendOrgDeletionCompleteEmail` helper's `data` object. The org ID is unique, stable, and can be cross-referenced in logs and the `deletionRequests` table (`entityId` column).

No additional changes needed here — Phase 1 already passes `referenceId` to the template:
```typescript
referenceId: `DEL-${org.id.slice(0, 8)}`,
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `purgeOrganization queues org-deletion-complete email after successful purge`
- `org-deletion-complete email includes orgName, requestDate, completionDate, referenceId`
- `email is not sent when purgeOrganization returns false (concurrent cancel)`
- `email is not sent if no recipient email can be resolved (warning logged)`
- `referenceId format is DEL-{first 8 chars of org.id}`

### Success Criteria:

#### Automated Verification:
- [x] Email template renders without errors (build passes)
- [x] Template is registered in the templates map
- [x] Tests verify email is queued with correct template and data
- [x] TypeScript compiles without errors

#### Manual Verification:
- [x] Email preview renders correctly (check via email dev server if available)
- [x] After org purge, owner receives completion email with reference ID

---

## Phase 3: Frontend Modal Update

### Overview
Add "uploaded files and data exports" to the deletion consequences list in the frontend modal. Now that R2 cleanup is real, users should know their files are included in the deletion.

### Implementation:

#### 1. Update Delete Organization Modal
**File**: `apps/web/src/components/settings/delete-organization-modal.tsx`
**Changes**: Add a line item to the "What gets deleted" list mentioning uploaded files, avatars, and data exports.

Find the consequences list (step 1 of the modal) and add:
```tsx
// Add to the list of things that get deleted:
{ icon: HardDrive, label: 'Uploaded files, avatars, and data exports' }
```

This ensures users give informed consent about file deletion before confirming.

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- N/A (UI text change, covered by manual verification)

### Success Criteria:

#### Automated Verification:
- [x] TypeScript compiles without errors
- [x] Build passes

#### Manual Verification:
- [x] Modal shows "Uploaded files, avatars, and data exports" in the consequences list
- [x] Text is clear and non-jargon

---

## Testing Strategy

Tests are written alongside each phase (TDD). The primary test file is:
- `apps/api/src/modules/deletion/deletion-purge.processor.test.ts`

Key testing approach:
- Mock `StorageService` with `isConfigured`, `listObjects`, and `deleteObject` spies
- **Add `leftJoin` to the Drizzle chain proxy** (line ~43 of test: `chain.leftJoin = terminalOrChain;`)
- **Update constructor instantiation** (line ~132): pass `mockStorage` as second argument
- Mock `isConfigured()` to test both configured/unconfigured paths
- Verify error isolation: storage failures don't propagate to purge result
- Verify the boolean return from `purgeOrganization` gates cleanup + email
- Verify email queue receives correct template + data including `referenceId`
- Replace the existing "known limitation" test (line 481) with positive assertions
- **Update `queryResults` arrays** in existing tests to account for the join. The result shape changes from a flat org row to `{ organizations: buildOrg(), users: { id: 'user-1', email: 'owner@test.com', name: 'Owner' } }`. Every existing org-purge test that uses `[org]` as a query result must become `[{ organizations: org, users: mockUser }]`

Mock setup:
```typescript
const mockStorage = {
  isConfigured: vi.fn().mockReturnValue(true),
  listObjects: vi.fn().mockResolvedValue([]),
  deleteObject: vi.fn().mockResolvedValue(undefined),
};
```

## Performance Considerations

- `listObjects` is paginated (handles >1000 objects) — no memory concern
- Per-object `deleteObject` is sequential — acceptable at current scale (orgs rarely have >100 files)
- If scale becomes a concern later, add `DeleteObjectsCommand` batch (up to 1000 keys per call)
- Storage cleanup runs AFTER the transaction commits, so it doesn't hold DB locks
- The processor has `concurrency: 1` and `lockDuration: 300_000ms` — plenty of headroom
- Queries capped at `.limit(100)` — if more exist, the next daily cron run picks them up
- **Safety net**: `avatar-cleanup.worker.ts` already handles orphaned avatars on its own daily schedule. If R2 deletion fails during purge, avatars will still be cleaned within 24h. Export files do NOT have a separate cleanup worker, so the purge processor is the sole cleanup path for exports.

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | Storage deletions are external API calls, not DB updates. Sequential is correct here (rate limiting). |
| QR-002: All queries must have limits | Yes | Both org and user queries include `.limit(100)`. If more than 100 exist, the next cron run (daily 4 AM UTC) picks them up. |
| QR-003: No raw parseInt | No | No parsing in this change. |
| QR-004: JSONB typed access | No | No JSONB columns involved. |
| QR-005: Rate limiting fail closed | No | Not a rate-limiting change. |
| QR-006: Dedup/idempotency TTL | No | Not a dedup mechanism. |
| QR-007: Token validation | No | No tokens. |
| QR-008: Public endpoints rate limiting | No | No endpoints added. |
| QR-009: Fire-and-forget error logging | Yes | Storage cleanup errors are logged at ERROR level with structured context (key, entityId). |
| QR-010: Loops/waits must have timeouts | Yes | `listObjects` pagination has implicit timeout via S3 client config. The loop terminates when `ContinuationToken` is undefined. |
| QR-011: DB commit must not precede fallible side-effects | Yes | Intentionally violating this rule — storage cleanup AFTER DB commit is the correct design. R2 failures must NOT roll back the DB deletion. Orphaned R2 objects are recoverable; orphaned DB references are not. |
| QR-012: No hardcoded string literals | Yes | Prefixes (`avatars/`, `exports/`) are inline but parameterized with entityId. Acceptable for clarity. |
| QR-013: Centralized config | No | No new env vars. Uses existing `appConfig.frontendUrl`. |
| QR-014: Distinct states | No | No new status fields. |
| QR-015: Bulk-load before loop | No | Storage deletions are sequential external API calls, not DB queries. |

## Migration Notes

No database migrations needed. This change only adds logic to the existing processor and creates a new email template.

## References

- Original ticket: GitHub issue #365
- Pattern to follow: `apps/api/src/modules/export/export-expiry.service.ts:43-53`
- Storage service: `apps/api/src/common/services/storage.service.ts:60-86`
- Existing org deletion flow: `apps/api/src/modules/organizations/organizations.service.ts:177-370`
- Existing email templates: `packages/email/src/templates/account-deletion-complete.tsx`, `org-deletion-initiated.tsx`
- Known limitation test: `apps/api/src/modules/deletion/deletion-purge.processor.test.ts:481`
- Frontend deletion UI: `apps/web/src/components/settings/delete-organization-modal.tsx`
