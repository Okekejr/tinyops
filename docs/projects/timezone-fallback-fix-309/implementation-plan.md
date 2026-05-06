## AI Context Summary

- **Purpose**: Fix silent timezone fallback failures in digest processor — skip orgs with invalid timezones, notify admins, add error logging
- **Use When**: Implementing issue #309 (revised scope: timezone bug + safeCompare comment)
- **Key Components**: DigestProcessor timezone helpers, processOrg skip logic, admin notification, email template safety, safeCompare documentation
- **Critical Dependencies**: digest.processor.ts, webhook.service.ts, existing IANA validation in update-org.dto.ts, notifications table
- **Common Patterns**: Fail-safe skip on corrupt data, error-level logging, admin notification for data issues
- **Related Files**: apps/api/src/modules/notifications/digest.processor.ts, apps/api/src/modules/webhooks/webhook.service.ts, apps/api/src/modules/organizations/dto/update-org.dto.ts

# Timezone Fallback Fix — Issue #309

## Skills To Be Used

- **manage-tests**: Phase 1 (updating digest processor tests)

## Overview

The digest processor has two private timezone helper methods that silently degrade to UTC on invalid timezone strings. While the API layer already validates timezone input via Zod (`Intl.supportedValuesOf('timeZone')`), invalid values could exist in the database from:
- Direct DB edits
- Edge cases where `Intl` implementations differ between Node versions

When fallback fires, the processor sends digests at the UTC-equivalent hour instead of the org's local time. For an org in UTC+10, this could mean receiving a "morning digest" at midnight. The current behavior is worse than not sending at all.

**The fix**: When an invalid timezone is detected, skip the org (don't send at wrong time), log an error, and insert an in-app notification to the org admin so they can self-repair via Settings. Also protect the email template's timezone usage and document the safeCompare pattern.

## Current State Analysis

### Timezone Helpers (digest.processor.ts:282-301)

```typescript
private getHourInTimezone(date: Date, timezone: string): number {
  try {
    const formatted = date.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: timezone });
    return parseInt(formatted, 10);
  } catch {
    return date.getUTCHours(); // silent — no logging
  }
}

private getDateStringInTimezone(date: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date);
  } catch {
    return date.toISOString().slice(0, 10); // silent — no logging
  }
}
```

**Problems**:
1. No logging — team has no visibility into invalid timezone data
2. Fallback to UTC causes the `orgHour < 9` gate to pass/fail at the wrong wall-clock time
3. Users receive digests at wrong times indefinitely with no notification or self-repair path
4. A third usage at line 249 (`toLocaleDateString` in email template data) would throw unhandled if reached

### Third Timezone Usage (digest.processor.ts:249)

```typescript
date: now.toLocaleDateString('en-US', {
  month: 'long', day: 'numeric', year: 'numeric',
  timeZone: org.timezone, // throws RangeError on invalid timezone
}),
```

If the two helpers fall back to UTC and processing continues, this call at line 249 throws. The outer per-member catch (line 130) catches it as "Digest failed for user" but masks the root cause.

### Frontend Fallback (organization-tab.tsx)

The frontend does `org.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone` — if the stored timezone is invalid (but non-empty), the UI displays it as-is without validation, potentially showing incorrect schedule information.

### Existing Validation (update-org.dto.ts:5,20-23)

```typescript
const ianaTimezones = new Set(Intl.supportedValuesOf('timeZone'));
timezone: z.string().refine((tz) => ianaTimezones.has(tz), 'Invalid timezone').optional(),
```

**This already prevents new invalid timezones from being written.** The fix handles legacy/corrupt data at runtime.

### safeCompare (webhook.service.ts:307-311)

```typescript
private safeCompare(a: string, b: string): boolean {
  const hashA = createHmac('sha256', 'compare').update(a).digest();
  const hashB = createHmac('sha256', 'compare').update(b).digest();
  return timingSafeEqual(hashA, hashB);
}
```

**This is correct.** `crypto.timingSafeEqual` throws on unequal-length buffers. The HMAC normalizes arbitrary-length strings to fixed 32-byte digests. The static key `'compare'` is intentional — only timing-safety matters here, not authenticity. Needs a comment, not a rewrite.

### Key Discoveries:
- API validation already exists — `update-org.dto.ts:5` uses `Intl.supportedValuesOf('timeZone')`
- The `organizations.timezone` column defaults to `'UTC'` and is NOT NULL (`packages/db/src/schema/organizations.ts:18`)
- Migration `0005_wild_skrulls.sql` set all existing orgs to 'UTC' default — so invalid data can only come from direct DB edits or Node version Intl differences
- Existing tests verify both happy path and fallback behavior (`digest.processor.test.ts:118-153`)
- The audit baseline already tracks this as issue #309
- There are three places in digest.processor.ts that use `org.timezone`: lines 118, 188/204, and 249

## What We're NOT Doing

- **Not adding API-layer timezone validation** — already exists in `update-org.dto.ts`
- **Not rewriting `safeCompare`** — it's correct; only adding a comment
- **Not adding a database migration** — no schema changes needed
- **Not creating a "governance hygiene" feature** — that's a separate product initiative
- **Not adding frontend timezone validation to the settings page** — the write path already validates; if an org has corrupt data, the admin notification will direct them to Settings where the picker only shows valid options

## Implementation Approach

When the digest processor detects an invalid timezone:
1. **Skip the org** — do not send at potentially the wrong time (safer than wrong delivery)
2. **Log at error level** — ops visibility for investigation
3. **Insert an in-app notification** to the org owner — self-service repair path via Settings
4. **Rate-limit the notification** — only one per org per 24h to avoid spam

This converts an invisible, indefinite failure into a visible, actionable one.

---

## Phase 1: Timezone Validation Helper + Skip Logic

### Overview
Add a timezone validation method. When invalid, skip the org, log the error, and notify the admin. Also protect the email template's timezone usage.

### Implementation:

#### 1. Add timezone validation helper
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Add a private method that validates timezone before any processing

```typescript
private isValidTimezone(timezone: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}
```

#### 2. Skip org on invalid timezone in processOrg
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Add validation check at the top of `processOrg`, before the hour check

```typescript
private async processOrg(org: {
  id: string;
  timezone: string;
  ownerId: string;
}): Promise<number> {
  if (!this.isValidTimezone(org.timezone)) {
    logger.error({ timezone: org.timezone, orgId: org.id }, 'Invalid timezone in org — skipping digest');
    await this.notifyInvalidTimezone(org);
    return 0;
  }

  const orgHour = this.getHourInTimezone(new Date(), org.timezone);
  if (orgHour < 9) return 0;
  // ... rest unchanged
}
```

**Rationale**: Skipping is safer than delivering at the wrong time. The user misses one digest cycle (which they can see in-app) rather than getting a "morning summary" at midnight.

#### 3. Add admin notification method (rate-limited to 1 per 24h per org)
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Add a private method that inserts an in-app notification for the org owner. Uses a constant for the title to keep the dedup query and insert in sync.

```typescript
private static readonly INVALID_TZ_TITLE = 'Invalid timezone setting';

private async notifyInvalidTimezone(org: { id: string; ownerId: string; timezone: string }): Promise<void> {
  const db = getDb();

  const [recent] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.orgId, org.id),
        eq(notifications.category, 'integration_issues'),
        eq(notifications.title, DigestProcessor.INVALID_TZ_TITLE),
        gt(notifications.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
      ),
    )
    .limit(1);

  if (recent) return;

  await db.insert(notifications).values({
    userId: org.ownerId,
    orgId: org.id,
    category: 'integration_issues',
    title: DigestProcessor.INVALID_TZ_TITLE,
    body: 'Your organization timezone is not recognized. Digest delivery is suspended until you select a valid timezone in Settings.',
    severity: 'warning',
    actionUrl: '/settings/organization',
  });
}
```

#### 4. Keep timezone helpers but add logging for defense-in-depth
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: The helpers are still used after the validation gate (for the happy path). But add logging in catch blocks as defense-in-depth in case the validation check passes but formatting still fails (shouldn't happen, but protects against runtime inconsistencies).

```typescript
private getHourInTimezone(date: Date, timezone: string, orgId: string): number {
  try {
    const formatted = date.toLocaleString('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: timezone,
    });
    const hour = parseInt(formatted, 10);
    if (Number.isNaN(hour)) {
      logger.error({ timezone, orgId }, 'Timezone format returned NaN — falling back to UTC');
      return date.getUTCHours();
    }
    return hour;
  } catch {
    logger.error({ timezone, orgId }, 'Timezone formatting failed — falling back to UTC');
    return date.getUTCHours();
  }
}

private getDateStringInTimezone(date: Date, timezone: string, orgId: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(date);
  } catch {
    logger.error({ timezone, orgId }, 'Timezone formatting failed — falling back to UTC');
    return date.toISOString().slice(0, 10);
  }
}
```

**Note on parseInt/NaN**: Added a `Number.isNaN` guard on the `parseInt` result. While `Intl` with `hour: 'numeric', hour12: false` always returns a numeric string on known Node versions, this guard prevents NaN propagation if behavior ever differs (addresses QR-003 in spirit).

#### 5. Protect email template timezone usage
**File**: `apps/api/src/modules/notifications/digest.processor.ts`
**Changes**: Wrap the `toLocaleDateString` call at line 245-250 with a safe fallback

Replace:
```typescript
date: now.toLocaleDateString('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: org.timezone,
}),
```

With:
```typescript
date: this.formatDateForEmail(now, org.timezone),
```

Add helper:
```typescript
private formatDateForEmail(date: Date, timezone: string): string {
  try {
    return date.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone,
    });
  } catch {
    return date.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }
}
```

**Note**: This is defense-in-depth. The `isValidTimezone` check at the top of `processOrg` should catch invalid timezones before reaching this point. But if a timezone is valid for `Intl.DateTimeFormat` but somehow invalid for `toLocaleDateString` (extremely unlikely), this prevents the entire digest from failing.

#### 6. Update call sites for new helper signatures
- Line 118: `this.getHourInTimezone(new Date(), org.timezone, org.id)`
- Line 188: `this.getDateStringInTimezone(new Date(), org.timezone, org.id)`
- Line 204: `this.getDateStringInTimezone(latestMarker.createdAt, org.timezone, org.id)`

### Tests (write alongside implementation — TDD):

#### Unit Tests:

**Test type assertion updates**: The test file at `digest.processor.test.ts:121,129,139,147` uses `as unknown as { getDateStringInTimezone: (d: Date, tz: string) => string }`. These must be updated to match new signatures:
- `(d: Date, tz: string, orgId: string) => string` for `getDateStringInTimezone`
- `(d: Date, tz: string, orgId: string) => number` for `getHourInTimezone`

**Logger assertion pattern**: The existing mock at lines 4-6 (`logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }`) is already wired for verification. Use:
```typescript
expect(logger.error).toHaveBeenCalledWith(
  expect.objectContaining({ timezone: 'Invalid/Timezone', orgId: 'org-1' }),
  expect.any(String),
);
```

**New tests to add**:
- `isValidTimezone()`: returns true for 'America/New_York', false for 'Invalid/Timezone'
- `processOrg()`: when timezone is invalid, returns 0 (skips) and calls `logger.error`
- `processOrg()`: when timezone is invalid, inserts a notification for the org owner
- `processOrg()`: does not insert duplicate notification if one was sent within 24h
- `getHourInTimezone()`: returns UTC hours and calls `logger.error` on invalid timezone
- `getDateStringInTimezone()`: returns ISO date and calls `logger.error` on invalid timezone
- `getHourInTimezone()`: handles NaN from `parseInt` gracefully (mock `toLocaleString` to return non-numeric)
- `formatDateForEmail()`: falls back to UTC formatting on invalid timezone (new call site replacing inline `toLocaleDateString` at line 245)

#### Integration Tests:
- Not needed — changes are internal to the processor with no external service calls

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test -- digest.processor` passes
- [ ] TypeScript compiles cleanly: `pnpm --filter @tinyops/api tsc --noEmit`
- [ ] Lint passes: `pnpm --filter @tinyops/api lint`

#### Manual Verification:
- [ ] Passing an invalid timezone to `processOrg` skips the org (returns 0)
- [ ] A notification is inserted with category `integration_issues` and actionUrl `/settings/organization`
- [ ] No duplicate notification within 24h window
- [ ] `logger.error` is called with timezone and orgId context

---

## Phase 2: Document safeCompare Rationale

### Overview
Add a one-line comment explaining why `safeCompare` uses HMAC instead of raw `timingSafeEqual`.

### Implementation:

#### 1. Add comment to safeCompare
**File**: `apps/api/src/modules/webhooks/webhook.service.ts`
**Changes**: Add comment above the method

```typescript
// HMAC normalizes variable-length inputs to fixed-size buffers for timingSafeEqual (which throws on length mismatch)
private safeCompare(a: string, b: string): boolean {
```

### Tests:
No tests needed — documentation-only change.

### Success Criteria:

#### Automated Verification:
- [ ] TypeScript compiles cleanly
- [ ] Lint passes

#### Manual Verification:
- [ ] Comment accurately describes the behavior

---

## Testing Strategy

Tests are written alongside Phase 1 implementation (TDD approach). The existing test file (`digest.processor.test.ts`) already has tests for both helpers at lines 118-153. Changes needed:

1. Update existing fallback tests to verify `logger.error` is called
2. Update type assertions in tests to match new signatures (add `orgId: string` param)
3. Add new test cases for `isValidTimezone`, `processOrg` skip logic, `notifyInvalidTimezone` rate-limiting, `formatDateForEmail` fallback, and NaN guard
4. The existing logger mock at line 4-6 is already sufficient — no mock changes needed

---

## Performance Considerations

- `isValidTimezone` creates an `Intl.DateTimeFormat` instance per org per run. This is cheap (microseconds) and only runs once per org.
- The 24h dedup query for admin notifications uses a filtered query per invalid org. No composite index is required at this scale (at most a handful of invalid orgs; the processor runs at `concurrency: 1` so no TOCTOU race). If invalid orgs ever become numerous, a composite index on `(orgId, category, createdAt)` would help, but that is not expected.
- No performance regression for the happy path (valid timezones) — the validation check is O(1).

---

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB updates in a loop — the notification insert is one per org, outside any loop |
| QR-002: All queries must have limits | Yes | The dedup query in `notifyInvalidTimezone` uses `.limit(1)` |
| QR-003: No raw parseInt | Yes | Added `Number.isNaN` guard after `parseInt` in `getHourInTimezone` with UTC fallback |
| QR-004: JSONB typed access | No | No JSONB columns involved |
| QR-005: Rate limiting fail closed | No | Not applicable |
| QR-006: Dedup TTL | Yes | Admin notification dedup checks `createdAt > now - 24h` (time-based, not capacity-based) |
| QR-007: Token format validation | No | Not applicable |
| QR-008: Public endpoint rate limit | No | Not applicable |
| QR-009: Fire-and-forget error logging | No | Not directly applicable (QR-009 covers non-awaited promises; this fix is synchronous try/catch). However, the principle of "never silently swallow errors" inspired the `logger.error` addition |
| QR-010: Loops must have timeouts | No | Not applicable |
| QR-011: DB commit before fallible side-effects | No | Not applicable |
| QR-012: No hardcoded string literals | Yes | Category `'integration_issues'` is used from the existing `DIGEST_CATEGORIES`-style pattern already established in this file; notification title/body are user-facing strings, not enum-like status values |
| QR-013: Centralized config | No | Not applicable |
| QR-014: Distinct states | No | Not applicable |
| QR-015: Bulk-load before loop | No | Not applicable |

---

## Migration Notes

No database migration needed. The `organizations.timezone` column already exists with correct constraints (NOT NULL, DEFAULT 'UTC', VARCHAR(64)). The admin notification uses existing columns in the `notifications` table.

---

## Alerting Recommendation

After deployment, add a log-based alert rule: if the pattern `"Invalid timezone in org"` appears more than 0 times in any 1-hour window, create a ticket or notify on-call. This converts passive log visibility into active incident response. Implementation of the alert itself is outside this PR's scope (infrastructure/ops concern), but should be done at deploy time.

---

## References

- Original issue: https://github.com/Okekejr/tinyops/issues/309
- Digest processor: `apps/api/src/modules/notifications/digest.processor.ts:282-301`
- Third timezone usage (email template): `apps/api/src/modules/notifications/digest.processor.ts:249`
- Frontend timezone fallback: `organization-tab.tsx` (displays stored value without validation)
- Existing IANA validation: `apps/api/src/modules/organizations/dto/update-org.dto.ts:5,20-23`
- safeCompare: `apps/api/src/modules/webhooks/webhook.service.ts:307-311`
- Existing tests: `apps/api/src/modules/notifications/digest.processor.test.ts:118-153`
- Quality rules: `docs/context/quality-rules.md`
- Audit baseline: `docs/context/audit-baseline.md` (issue #309 tracked)
