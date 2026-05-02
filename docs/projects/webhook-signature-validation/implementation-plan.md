## AI Context Summary

- **Purpose**: Fix critical security bypass where policy webhook signature validation is always skipped, add full webhook secret management UI, delivery logging, rate limiting, and 2-phase migration rollout
- **Use When**: Implementing issue #201 — policy webhook signature validation
- **Key Components**: PolicyWebhookController, organizations schema, credential-encryption, WebhookRateLimiter, settings Security tab, policy webhook setup wizard, delivery log
- **Critical Dependencies**: Drizzle ORM migration, Redis (rate limiting/dedup), credential-encryption.ts (ENCRYPTION_KEY env var), existing webhook patterns in rules module
- **Common Patterns**: HMAC-SHA256 timing-safe verification, secret rotation with 24h grace period, Redis Lua rate limiting, NestJS controller + service, apiClient fetch wrapper, Framer Motion tab animations
- **Related Files**: `policy-webhook.controller.ts`, `webhook.service.ts`, `webhook-rate-limiter.ts`, `credential-encryption.ts`, `organizations.ts` (schema), `settings/page.tsx`, `webhook-url-display.tsx`, `api-key-manager.tsx`, `webhook-delivery-log.tsx`

# Webhook Signature Validation Fix — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 2 and Phase 4

## Overview

The policy webhook endpoint (`POST /api/webhooks/github/:orgId`) has never validated signatures because the `policyWebhookSecret` column was never added to the database. The `getWebhookSecret()` method always returns `null`, so the `if (secret)` guard at line 41 of `policy-webhook.controller.ts` is never entered. This allows any caller to trigger policy evaluations on arbitrary PRs without authentication.

This plan fixes the vulnerability and adds the full stack: encrypted secret storage, fail-closed verification, rate limiting, payload validation, delivery logging, a guided setup wizard, activity monitoring, secret rotation, and a 2-phase migration rollout for existing orgs.

## Current State Analysis

### The Vulnerability
- **File**: `apps/api/src/modules/policies/policy-webhook.controller.ts:112-122`
- `getWebhookSecret()` reads `org.policyWebhookSecret` but the column doesn't exist in the organizations schema
- Line 119 explicitly comments: `// policyWebhookSecret column does not exist yet — always returns null.`
- Line 41: `if (secret)` — fail-open pattern; skips all verification when secret is null

### What's Missing (Beyond the Secret)
- **Rate limiting**: No per-org rate limiting on the webhook endpoint (rules webhook uses `WebhookRateLimiter` with Redis)
- **Payload size validation**: No size check (rules webhook enforces 256KB via `MAX_PAYLOAD_BYTES`)
- **Delivery logging**: No persistent log (rules webhook logs all deliveries to `webhook_deliveries` table)
- **Deduplication**: In-memory `Map<string, number>` at line 17 — won't survive restarts, no size bound, no multi-instance support
- **Error codes**: Lines 43, 50 throw `SESSION_EXPIRED` instead of a webhook-specific code
- **Ping bypass**: Line 36-38 returns `{ ok: true, event: 'ping' }` before any signature check
- **Raw body**: Line 45 uses `JSON.stringify(req.body)` instead of `req.rawBody` buffer — could cause signature mismatch if Express reformats the JSON

### Correct Patterns Already in Codebase
| Pattern | Source File | Key Lines |
|---------|------------|-----------|
| HMAC-SHA256 + timingSafeEqual | `webhook.service.ts` | 262-266 |
| Dual-secret rotation (24h grace) | `rules.service.ts` | 312-320 |
| Redis rate limiting (Lua script) | `webhook-rate-limiter.ts` | 4-10, 28 |
| Payload size validation (256KB) | `webhook.service.ts` | 10, 77-88 |
| Delivery logging to DB | `webhook.service.ts` | 48-56, 249-254 |
| AES-256-GCM encryption at rest | `credential-encryption.ts` | 15-25 |
| Secret generation (32 bytes hex) | `rules.service.ts` | 25-26 |
| "Shown once" UI pattern | `api-key-manager.tsx` | 96-120 |
| Secret masked/reveal/copy/rotate | `webhook-url-display.tsx` | 70-118 |
| Listening indicator with ping detect | `webhook-listening-indicator.tsx` | 47-111 |
| Delivery log with expandable rows | `webhook-delivery-log.tsx` | 74-185 |

### Key Decisions

**Where to store the secret**: On the `organizations` table (not policies, not integrations).
- The webhook URL is per-org (`/api/webhooks/github/:orgId`), not per-policy
- One org has one GitHub webhook that triggers ALL its policies
- The integration credentials table stores GitHub PATs, not webhook secrets — different concern
- Following the rules pattern (per-rule secret) but scoped to org level

**Encryption**: Encrypt the secret at rest using existing `credential-encryption.ts` (AES-256-GCM). The rules table stores webhook secrets as plaintext VARCHAR — we improve on that pattern here.

## What We're NOT Doing

- Not changing the webhook URL format (`/api/webhooks/github/:orgId` stays the same)
- Not adding HMAC toggle (GitHub always uses `x-hub-signature-256` with SHA-256 — no need for a separate HMAC mode)
- Not building a standalone webhooks management page (this is scoped to the Security tab in settings)
- Not migrating rules webhook secrets to encrypted storage (separate issue)
- Not adding GitHub App-based webhook setup (auto-provisioning via GitHub API) — manual setup with guided wizard
- Not adding email notifications for webhook failures (in-app only for now)

## Implementation Approach

**5 phases, sequential dependencies:**

1. **Database + Backend Core** — Schema migration, encrypted secret storage, fail-closed verification, rate limiting, payload validation, delivery logging, new error codes
2. **API Endpoints** — Secret generation, rotation, webhook status, delivery log retrieval, test ping
3. **Frontend: Security Tab + Setup Wizard** — New settings tab, empty state, 3-step guided setup, secret display
4. **Frontend: Monitoring + Rotation + Error States** — Activity log, health indicators, rotation flow, banners, policies page integration
5. **Migration Rollout** — 2-phase: accept unsigned with deprecation → require signatures

---

## Phase 1: Database + Backend Core

### Overview
Add the schema columns, create the delivery log table, fix the controller to fail-closed, add rate limiting, payload validation, delivery logging, and proper error codes.

### Implementation

#### 1.1 Database Schema — Organizations Table
**File**: `packages/db/src/schema/organizations.ts`
**Changes**: Add 3 columns for webhook secret management

Add after `avatarUrl` (line 22):
```typescript
policyWebhookSecret: text('policy_webhook_secret'),
previousPolicyWebhookSecret: text('previous_policy_webhook_secret'),
previousPolicySecretExpiresAt: timestamp('previous_policy_secret_expires_at', { withTimezone: true }),
policySecretConfiguredAt: timestamp('policy_secret_configured_at', { withTimezone: true }),
policySignatureEnforcedAt: timestamp('policy_signature_enforced_at', { withTimezone: true }),
```

Using `text` (not `varchar(64)`) because encrypted values are longer than the raw secret (IV + authTag + ciphertext ≈ 120+ chars). `policySecretConfiguredAt` is set when a secret is first generated (used by the `GET /status` response). `policySignatureEnforcedAt` tracks when enforcement transitions from "accept unsigned" to "require signatures" (used in Phase 5 migration rollout). Both columns are included in this single migration to avoid a second schema change later.

#### 1.2 Database Schema — Policy Webhook Deliveries Table
**File**: `packages/db/src/schema/policy-webhook-deliveries.ts` (NEW)
**Changes**: Create delivery log table mirroring `webhook-deliveries.ts` but with `orgId` instead of `ruleId`

```typescript
import { pgTable, uuid, varchar, jsonb, timestamp, integer, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations';

export const policyWebhookDeliveries = pgTable(
  'policy_webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 20 }).notNull(),
    statusCode: integer('status_code').notNull(),
    event: varchar('event', { length: 50 }),
    action: varchar('action', { length: 50 }),
    repo: varchar('repo', { length: 255 }),
    prNumber: integer('pr_number'),
    requestHeaders: jsonb('request_headers'),
    requestBodySize: integer('request_body_size'),
    sourceIp: varchar('source_ip', { length: 45 }),
    deliveryId: varchar('delivery_id', { length: 255 }),
    rejectReason: varchar('reject_reason', { length: 255 }),
    signatureValid: varchar('signature_valid', { length: 20 }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_policy_webhook_deliveries_org_id').on(table.orgId),
    index('idx_policy_webhook_deliveries_org_received').on(table.orgId, table.receivedAt),
  ],
);
```

#### 1.3 Schema Exports + Migration
**File**: `packages/db/src/schema/index.ts`
**Changes**: Export the new table

**File**: `packages/db/src/migrations/` (generated)
**Changes**: Run `drizzle-kit generate` to produce SQL migration file, then `db:migrate` to apply

#### 1.4 Shared Types — New Error Code
**File**: `packages/shared/src/types.ts` (or wherever `ErrorCode` is defined)
**Changes**: Add `WEBHOOK_SIGNATURE_INVALID` and `WEBHOOK_SIGNATURE_MISSING` to the ErrorCode union

#### 1.5 Policy Webhook Service (NEW)
**File**: `apps/api/src/modules/policies/policy-webhook.service.ts` (NEW)
**Changes**: Extract webhook-specific logic into a dedicated service

```typescript
@Injectable()
export class PolicyWebhookService {
  constructor(
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  // Secret management (generate, rotate, retrieve + decrypt)
  async generateSecret(orgId: string): Promise<string> { ... }
  async rotateSecret(orgId: string, gracePeriodHours: number): Promise<{ newSecret: string; oldSecretExpiresAt: Date }> { ... }
  async getDecryptedSecret(orgId: string): Promise<{ current: string | null; previous: string | null; previousExpiresAt: Date | null }> { ... }

  // Signature verification (fail-closed, timing-safe)
  verifySignature(rawBody: Buffer, signature: string, secret: string): boolean { ... }

  // Rate limiting (reuse WebhookRateLimiter pattern, key: `policy-webhook:rate:${orgId}`)
  async checkRateLimit(orgId: string): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> { ... }

  // Delivery logging
  async logDelivery(delivery: PolicyWebhookDeliveryInput): Promise<void> { ... }
  async getDeliveries(orgId: string, limit: number, offset: number): Promise<PolicyWebhookDelivery[]> { ... }
  async getDeliveryStats(orgId: string, days: number): Promise<{ total: number; successful: number; failed: number; avgResponseMs: number }> { ... }
  async getLastDelivery(orgId: string): Promise<{ receivedAt: string } | null> { ... }

  // Deduplication (Redis-backed, falls back to in-memory)
  async isDuplicate(orgId: string, deliveryId: string): Promise<boolean> { ... }
  async markProcessed(orgId: string, deliveryId: string): Promise<void> { ... }
}
```

Key implementation details:
- `generateSecret`: Uses `randomBytes(32).toString('hex')`, encrypts via `encrypt()` from `credential-encryption.ts`, stores encrypted value
- `rotateSecret`: Moves current → previous with expiry, generates new, both encrypted
- `getDecryptedSecret`: Decrypts current + previous (if not expired) using `decrypt()`
- `verifySignature`: HMAC-SHA256 on raw body buffer, timing-safe comparison via `createHmac('sha256', 'compare')` pattern from `webhook.service.ts:262-266`
- `checkRateLimit`: Redis Lua script (same as `webhook-rate-limiter.ts:4-10`), key `policy-webhook:rate:${orgId}`, limit 120/min (higher than the rules webhook default of 60/min because one org-level policy webhook handles ALL repos — a monorepo burst from dependabot opening 50 PRs is legitimate traffic), graceful fallback if no Redis
- `isDuplicate` / `markProcessed`: Redis `SETEX` with 10-minute TTL on `policy-webhook:dedup:${orgId}:${deliveryId}`, falls back to in-memory Map with bounded size (max 10,000 entries)

#### 1.6 Rewrite PolicyWebhookController
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: Complete rewrite with defense-in-depth

Key changes from current implementation:
1. **Inject `PolicyWebhookService`** instead of direct DB access
2. **Use `RawBodyRequest<Request>`** type (import from `@nestjs/common`) for proper raw body access
3. **Add `ParseUUIDPipe` on `orgId` param** — rejects non-UUID strings with 400 (matches rules webhook pattern at `webhook.controller.ts:21`)
4. **Validate org exists** — return 404 for unknown orgIds to prevent log flooding and endpoint enumeration
5. **Content-type validation** — reject non-`application/json` requests with 415 (matches rules webhook pattern at `webhook.service.ts:58-75`)
6. **Verify signature on ALL events including ping** — move signature check before event routing
7. **Fail-closed**: If no secret is configured AND enforcement is enabled, reject with 401 (not skip)
8. **Rate limit** before any processing
9. **Payload size check**: Reject > 256KB with 413
10. **Log all deliveries** (accepted, rejected, rate-limited, duplicate)
11. **New error codes**: `WEBHOOK_SIGNATURE_MISSING`, `WEBHOOK_SIGNATURE_INVALID`
12. **Redis-backed deduplication** — remove in-memory Map. Fallback: in-memory Map with FIFO eviction at 10,000 entries (oldest entries evicted first when capacity reached)
13. **Migration grace period**: Accept unsigned during migration rollout (controlled by org's `policyWebhookSecret` and `policySignatureEnforcedAt` being null vs present)

Pseudocode for the new flow:
```
receiveGitHubWebhook(@Param('orgId', ParseUUIDPipe) orgId, headers, req):
  // 0. UUID validation via ParseUUIDPipe (rejects non-UUID orgIds with 400)

  // 1. Payload size check
  if req.rawBody.length > MAX_PAYLOAD_BYTES → 413 + log delivery

  // 2. Content-type validation
  contentType = headers['content-type']
  if !contentType.includes('application/json') → 415 + log delivery

  // 3. Org existence check (before rate limit to avoid creating Redis keys for non-existent orgs)
  org = findOrgById(orgId)
  if !org → 404 (do NOT log delivery — prevents table flooding from random UUIDs)

  // 4. Rate limit check (after org validation — only real orgs consume rate limit tokens)
  rateCheck = checkRateLimit(orgId)
  if !rateCheck.allowed → 429 + log delivery + Retry-After header

  // 5. Extract headers
  event = headers['x-github-event']
  deliveryId = headers['x-github-delivery']
  signature = headers['x-hub-signature-256']

  // 6. Signature verification (FAIL-CLOSED)
  try:
    secrets = getDecryptedSecret(orgId)
  catch decryptionError:
    // ENCRYPTION_KEY may be corrupted/rotated — all secrets unrecoverable
    log.critical({ orgId, error: decryptionError }, 'Failed to decrypt webhook secret')
    → 500 + log delivery with signatureValid='decryption_error'
    // Return 500 (not 401) to avoid misleading about signature validity

  if secrets.current:
    // Secret exists — MUST verify
    if !signature → 401 WEBHOOK_SIGNATURE_MISSING + log
    verified = verifySignature(req.rawBody, signature, secrets.current)
    if !verified && secrets.previous:
      verified = verifySignature(req.rawBody, signature, secrets.previous)
    if !verified → 401 WEBHOOK_SIGNATURE_INVALID + log
  else if org.policySignatureEnforcedAt:
    // Enforcement enabled but secret removed — reject
    → 401 WEBHOOK_SIGNATURE_MISSING + log
  else:
    // No secret configured, no enforcement — accept but flag as unverified (migration period)
    // Log with signatureValid='unconfigured'
    // Add response header: X-TinyOps-Signature-Warning: unsigned-accepted

  // 7. Deduplication (Redis-backed)
  if deliveryId && isDuplicate(orgId, deliveryId) → 200 duplicate + log
  markProcessed(orgId, deliveryId)

  // 8. Handle ping
  if event === 'ping' → 200 + log delivery as 'accepted'

  // 9. Filter events/actions (existing logic)
  // 10. Extract PR data (existing logic)
  // 11. Trigger evaluation (existing logic)
  // 12. Log successful delivery
```

#### 1.7 Update Policies Module
**File**: `apps/api/src/modules/policies/policies.module.ts`
**Changes**: Register `PolicyWebhookService` as provider, inject Redis

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- `policy-webhook.service.spec.ts`:
  - `generateSecret`: returns 64-char hex string, stores encrypted value in DB
  - `rotateSecret`: moves current to previous, sets expiry, generates new
  - `getDecryptedSecret`: decrypts current, decrypts previous if within grace, returns null if expired
  - `verifySignature`: correct HMAC passes, wrong secret fails, wrong body fails, timing-safe (no early exit on length mismatch)
  - `checkRateLimit`: allows under limit, rejects over limit, graceful degradation without Redis
  - `isDuplicate`: returns false first time, true second time, expires after TTL
  - `getDecryptedSecret`: returns `decryption_error` state when `decrypt()` throws (corrupted ciphertext or wrong ENCRYPTION_KEY), does NOT throw unhandled

- `policy-webhook.controller.spec.ts`:
  - Rejects non-UUID orgId with 400 (ParseUUIDPipe)
  - Rejects non-existent orgId with 404
  - Rejects non-JSON content-type with 415
  - Rejects when payload > 256KB (413)
  - Rejects when rate limited (429 with Retry-After)
  - Rejects when secret configured but no signature header (401 WEBHOOK_SIGNATURE_MISSING)
  - Rejects when signature invalid (401 WEBHOOK_SIGNATURE_INVALID)
  - Rejects when enforcement enabled but secret removed (401 WEBHOOK_SIGNATURE_MISSING)
  - Accepts when signature valid with current secret
  - Accepts when signature valid with previous secret (within grace period)
  - Accepts when no secret configured and no enforcement (migration mode) — logs as 'unconfigured', includes X-TinyOps-Signature-Warning header
  - Returns duplicate for same deliveryId
  - Handles ping event with signature verification
  - Returns 500 with signatureValid='decryption_error' when decrypt() fails (not 401)
  - Logs all deliveries regardless of outcome
  - Does NOT log delivery for non-existent orgId (prevents table flooding)

#### Integration Tests:
- Full request flow with real HMAC signature computation
- Verify delivery records are persisted in DB

### Success Criteria

#### Automated Verification:
- [x] `drizzle-kit generate` produces clean SQL migration
- [ ] Migration applies without error
- [ ] All unit tests pass
- [x] TypeScript compiles with no errors
- [ ] Lint passes

#### Manual Verification:
- [ ] Sending unsigned request to endpoint with configured secret returns 401
- [ ] Sending correctly signed request succeeds
- [ ] Sending request with rotated (previous) secret succeeds within grace period
- [ ] Rate limiting triggers at > 120 req/min per org
- [ ] Delivery records appear in database

---

## Phase 2: API Endpoints

### Overview
Add REST endpoints for the frontend to manage webhook secrets, view delivery logs, check webhook health, and send test pings.

### Implementation

#### 2.1 Policy Webhook Settings Controller (NEW)
**File**: `apps/api/src/modules/policies/policy-webhook-settings.controller.ts` (NEW)
**Changes**: New controller for webhook secret management endpoints

```
@Controller('api/policy-webhooks')
@UseGuards(JwtGuard, OrgGuard, RolesGuard)
```

Note: `orgId` is sourced from the JWT session via `req.user.orgId` (set by `OrgGuard`), not from URL params. This matches the pattern used by `policies.controller.ts`, `analytics.controller.ts`, etc.

Endpoints:

| Method | Path | Guard | Description |
|--------|------|-------|-------------|
| `GET` | `/status` | `@Roles('owner', 'admin', 'member')` | Get webhook config status: URL, hasSecret, lastDelivery, stats |
| `POST` | `/generate-secret` | `@Roles('owner', 'admin')` | Generate new secret (fails 409 if secret already exists; use rotate instead). Uses optimistic locking: `UPDATE ... SET secret = :new WHERE secret IS NULL` to prevent concurrent generation race conditions. `@Audit` |
| `POST` | `/rotate-secret` | `@Roles('owner', 'admin')` | Rotate with grace period, `@Audit` |
| `GET` | `/deliveries` | `@Roles('owner', 'admin')` | Paginated delivery log (limit max 100, default 20; offset params) |
| `GET` | `/deliveries/stats` | `@Roles('owner', 'admin')` | Delivery stats (total, success, failed, by day for sparkline) |
| `GET` | `/deliveries/last` | `@Roles('owner', 'admin', 'member')` | Last delivery timestamp |
| `POST` | `/test-ping` | `@Roles('owner', 'admin')` | Insert a synthetic ping delivery to verify frontend polling (labeled as "UI check" in response, not a real GitHub connection test) |
| `GET` | `/secret` | `@Roles('owner', 'admin')` | Return decrypted secret for copy button, `@Audit({ action: 'policy_webhook.secret_viewed' })` |
| `DELETE` | `/secret` | `@Roles('owner')` | Disable signature verification: nulls secret + enforcedAt columns, `@Audit({ action: 'policy_webhook.verification_disabled' })` |

Response shapes:

**GET /status**:
```json
{
  "webhookUrl": "https://api.tinyops.cc/api/webhooks/github/<orgId>",
  "hasSecret": true,
  "secretConfiguredAt": "2026-05-02T...",
  "lastDeliveryAt": "2026-05-02T...",
  "stats": { "total": 142, "successful": 140, "failed": 2 },
  "signatureEnforced": true,
  "migrationMode": false
}
```

Field semantics:
- `hasSecret`: true if a webhook secret is currently configured
- `secretConfiguredAt`: timestamp when the secret was first generated (from `policySecretConfiguredAt` column)
- `signatureEnforced`: true if unsigned requests are rejected (true when `hasSecret` is true OR `policySignatureEnforcedAt` is set)
- `migrationMode`: true if unsigned requests are still accepted (no secret AND no enforcement date). This tells the frontend to show the "not configured" warning.

**POST /generate-secret**:
```json
{
  "secret": "a7f3b2c9d1e4f6g8h0j2k4l6m8n0p2q4r6s8t0u2v4w6x8y0...",
  "webhookUrl": "https://api.tinyops.cc/api/webhooks/github/<orgId>"
}
```

Note: The secret is returned as a raw 64-character hex string (no prefix). GitHub uses the exact string pasted into its webhook settings as the HMAC key. Any prefix would cause a permanent signature mismatch because GitHub would sign with the prefix included while TinyOps verification would need to match exactly. The secret is identified by context (it appears in the "Signing Secret" field), not by a prefix.

**POST /rotate-secret**:
```json
{
  "newSecret": "raw hex...",
  "previousSecretExpiresAt": "2026-05-03T...",
  "gracePeriodHours": 24
}
```

**GET /deliveries**:
```json
{
  "data": [
    {
      "id": "uuid",
      "status": "accepted",
      "statusCode": 200,
      "event": "pull_request",
      "action": "opened",
      "repo": "owner/repo",
      "prNumber": 142,
      "signatureValid": "valid",
      "sourceIp": "140.82.xxx.xxx",
      "deliveryId": "github-delivery-id",
      "receivedAt": "2026-05-02T..."
    }
  ],
  "total": 142
}
```

**GET /deliveries/stats**:
```json
{
  "total": 142,
  "successful": 140,
  "failed": 2,
  "avgResponseMs": 84,
  "dailyVolume": [12, 18, 22, 15, 20, 30, 25]
}
```

#### 2.2 Update API Client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add policy webhook management methods

```typescript
// Policy Webhook
getPolicyWebhookStatus: () =>
  request<PolicyWebhookStatus>('/api/policy-webhooks/status'),

generatePolicyWebhookSecret: () =>
  request<{ secret: string; webhookUrl: string }>('/api/policy-webhooks/generate-secret', { method: 'POST' }),

rotatePolicyWebhookSecret: (gracePeriodHours = 24) =>
  request<{ newSecret: string; previousSecretExpiresAt: string; gracePeriodHours: number }>(
    '/api/policy-webhooks/rotate-secret',
    { method: 'POST', body: JSON.stringify({ gracePeriodHours }) },
  ),

getPolicyWebhookDeliveries: (limit = 20, offset = 0) =>
  request<{ data: PolicyWebhookDelivery[]; total: number }>(
    `/api/policy-webhooks/deliveries?limit=${limit}&offset=${offset}`,
  ),

getPolicyWebhookDeliveryStats: () =>
  request<PolicyWebhookDeliveryStats>('/api/policy-webhooks/deliveries/stats'),

getPolicyWebhookLastDelivery: () =>
  request<{ receivedAt: string | null }>('/api/policy-webhooks/deliveries/last'),

sendPolicyWebhookTestPing: () =>
  request<{ delivered: boolean }>('/api/policy-webhooks/test-ping', { method: 'POST' }),
```

#### 2.3 Shared Types
**File**: `packages/shared/src/types.ts`
**Changes**: Add TypeScript interfaces for the new API responses

```typescript
export interface PolicyWebhookStatus {
  webhookUrl: string;
  hasSecret: boolean;
  secretConfiguredAt: string | null;
  lastDeliveryAt: string | null;
  stats: { total: number; successful: number; failed: number };
  signatureEnforced: boolean;
  migrationMode: boolean;
}

export interface PolicyWebhookDelivery {
  id: string;
  status: string;
  statusCode: number;
  event: string | null;
  action: string | null;
  repo: string | null;
  prNumber: number | null;
  signatureValid: string | null;
  sourceIp: string | null;
  deliveryId: string | null;
  rejectReason: string | null;
  receivedAt: string;
}

export interface PolicyWebhookDeliveryStats {
  total: number;
  successful: number;
  failed: number;
  avgResponseMs: number;
  dailyVolume: number[];
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- `policy-webhook-settings.controller.spec.ts`:
  - GET /status returns correct shape with/without secret, includes migrationMode field
  - POST /generate-secret returns plaintext secret, persists encrypted, sets policySecretConfiguredAt
  - POST /generate-secret fails 409 if secret already exists (must rotate instead)
  - POST /generate-secret prevents concurrent generation (optimistic locking)
  - POST /rotate-secret returns new secret + expiry
  - GET /secret returns decrypted secret for owner/admin, audit-logged
  - GET /secret returns 403 for member role
  - DELETE /secret nulls all secret columns, returns org to migration state, owner-only
  - GET /deliveries returns paginated results
  - GET /deliveries/stats returns correct aggregations with trend data
  - Role guards enforce owner/admin on mutations, owner-only on DELETE

### Success Criteria

#### Automated Verification:
- [ ] All endpoint tests pass
- [x] TypeScript compiles with shared types
- [x] API client methods have correct return types

#### Manual Verification:
- [ ] `curl POST /api/policy-webhooks/generate-secret` returns 64-char hex secret
- [ ] `curl GET /api/policy-webhooks/status` reflects secret state
- [ ] `curl GET /api/policy-webhooks/deliveries` returns delivery log
- [ ] Unauthorized users get 403

---

## Phase 3: Frontend — Security Tab + Setup Wizard

### Overview
Add the "Security" tab to settings with the policy webhook configuration panel and 3-step guided setup wizard.

### Implementation

#### 3.1 Security Tab Component
**File**: `apps/web/src/components/settings/security-tab.tsx` (NEW)

This is the main Security tab content. It has two states:

**State A — No secret configured (empty state)**:
- Shield icon with radial gradient glow (subtle, matching premium design language)
- Heading: "Connect GitHub Webhooks"
- Body: "Policy enforcement requires GitHub to notify TinyOps when pull requests are opened or updated. This takes about 60 seconds."
- CTA button: "Set Up Webhook" → opens setup wizard
- Secondary link: "Already configured? Verify existing connection" → Opens a simplified verification panel (not the full wizard): generates a secret first (same as Step 1), then jumps directly to Step 3 (listening for ping). If the user already has a webhook in GitHub pointing to the correct URL, they only need to update the secret in GitHub's webhook settings and wait for a ping. The flow: generate secret → show secret with copy button → "Update the secret in your GitHub webhook settings, then save" → listen for ping.

**State B — Secret configured**:
- Policy Webhook Configuration card (see 3.2)
- Recent Deliveries mini-list (last 3, links to full activity view)

Data fetching: Uses `apiClient.getPolicyWebhookStatus()` via SWR/useEffect.

**State L — Loading (shown while API call is in-flight)**:
- Use the existing `<Skeleton>` component (imported in `connected-card.tsx:9`)
- Render 3 skeleton bars matching the config panel layout: one for status bar (h-10 w-full), one for URL field (h-9 w-3/4), one for secret field (h-9 w-1/2)
- Stagger shimmer with 50ms delay between bars
- Transition to State A or State B on data arrival using `AnimatePresence` with opacity fade

#### 3.2 Policy Webhook Config Panel
**File**: `apps/web/src/components/settings/policy-webhook-config.tsx` (NEW)

Displays when secret is configured. Sections:

1. **Status bar**: `StatusPulse` component (from `connected-card.tsx` pattern) + "Connected" / "Signature errors" / "No activity" + last delivery relative time + weekly stats summary
   - Green pulse: all recent deliveries succeeded
   - Amber pulse: signature failures in last hour
   - Red pulse: no deliveries received in 24h

2. **Endpoint URL**: Read-only input with copy button, showing `https://api.tinyops.cc/api/webhooks/github/{orgId}`

3. **Signing Secret**: Masked field (`••••••••••••••••`) with:
   - Eye icon toggle (reveal/hide) — pattern from `webhook-url-display.tsx:76-82`. Calls `GET /api/policy-webhooks/secret` to retrieve decrypted value. Audit-logged on each retrieval.
   - Copy button — copies the decrypted secret value
   - Rotate button — opens rotation flow (Phase 4)
   - Delete button (danger variant) — opens "Disable Verification" confirmation (see 4.6)

   The secret is encrypted at rest but retrievable by owner/admin users via the config panel. Each retrieval is audit-logged (`policy_webhook.secret_viewed`). This is the correct UX for a policy enforcement tool where users may need to re-configure GitHub webhooks. The reveal/copy/rotate pattern matches the existing `webhook-url-display.tsx` behavior for rules webhook secrets.

4. **Action row**: "View Activity Log" link + "Test Connection" button
   - "Test Connection" interaction: Click shows button loading state (spinner + "Testing..."). Calls `sendPolicyWebhookTestPing()` which inserts a synthetic delivery record. On success: button briefly shows checkmark + "UI check passed" (2s), then reverts. On failure: inline error below: "Could not deliver test event. Check your connection."
   - Note: This tests internal plumbing (frontend polling, API connectivity), NOT the GitHub-to-TinyOps connection. The real connection test is the ping in the setup wizard Step 3. Label clearly: button text is "Test UI Connection" (not just "Test Connection") with a tooltip on hover: "Checks that TinyOps can display delivery data. Does not send a request to GitHub." To test the full GitHub connection, users should use the "Re-verify Setup" link which opens Step 3 of the wizard.

5. **Mini delivery log**: Last 3 deliveries inline with status dot (green=200, red=401, amber=other), event type, repo, relative time. Expandable. "View all deliveries" link.

#### 3.3 Update Settings Page — Add Security Tab
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`

Changes:
- Import `Shield` from `lucide-react` (line 11 area)
- Import `SecurityTab` component
- Add to tabs array between `notifications` and `api` (after line 27):
  ```typescript
  { id: 'security', label: 'Security', icon: Shield },
  ```
- Add rendering case (after line 172):
  ```typescript
  {activeTab === 'security' && <SecurityTab />}
  ```
- Update `TabId` type to include `'security'`

#### 3.4 Setup Wizard (Slide-Over Panel)
**File**: `apps/web/src/components/settings/policy-webhook-setup.tsx` (NEW)

3-step slide-over panel (reuse the same slide-over pattern from policy simulation, issue #96).

**Step 1: Generate Secret**
- Progress bar: thin animated line, 33% filled
- Explanation text: "TinyOps will generate a cryptographic key used to verify that incoming webhooks are genuinely from GitHub. You will paste this into your GitHub webhook settings in the next step."
- "Generate Secret" button → calls `apiClient.generatePolicyWebhookSecret()`
- **Button states**: Default → Loading (spinner + "Generating...") → Success (shows secret) or Error
- **Error state**: If API call fails, replace button area with inline error card (amber background tint): "Unable to generate secret. Check your connection and try again." with a "Retry" button. Do NOT advance the progress bar. Do NOT show a toast (the wizard context needs inline feedback).
- After generation: display secret in monospace font (raw 64-char hex)
- Warning callout (amber background tint, NOT left-border): "Keep this secret secure. It is stored encrypted and accessible only to organization owners and admins."
- Copy button that shows checkmark on click (pattern from `api-key-manager.tsx:104-106`)
- Separate **"I've saved this secret"** button as the gate to Continue (matching the existing `api-key-manager.tsx:109-111` pattern). This is distinct from the Copy action — the user may save via password manager, screenshot, or direct paste into GitHub.
- The secret remains visible throughout all 3 wizard steps (it is needed in Step 2 for pasting into GitHub). "Shown once" means it cannot be retrieved after the wizard is closed, not that it disappears between steps.

**Step 2: Configure GitHub**
- Progress bar: 66% filled
- Instruction text: "Open your GitHub organization settings and add a new webhook with these values:"
- Copyable fields structured as a visual "form mirror" matching GitHub's webhook creation layout, with numbered labels:
  1. **Payload URL** (prominent, full-width monospace input with copy button): `https://api.tinyops.cc/api/webhooks/github/{orgId}`
  2. **Content type** (de-emphasized, just text with check icon): `application/json` (this is GitHub's default)
  3. **Secret** (prominent, full-width monospace input with copy button, subtle accent glow to draw attention as the critical new value): the 64-char hex secret from Step 1
- Events to subscribe: visual step-by-step guidance:
  1. "In GitHub's event selection, choose 'Let me select individual events' (not 'Just the push event', which is the default and will NOT trigger policy evaluations)"
  2. "Check ONLY 'Pull requests' from the list"
  3. "(This covers: opened, synchronize, reopened, labeled, unlabeled)"
  - Show a visual checklist with "Pull requests" checked and a note about not using the default "Just the push event" option
- "Open GitHub Settings" button → links to `https://github.com/organizations/{githubOrg}/settings/hooks/new`. Org name resolution: (a) If a single GitHub org is detected from the integration, auto-populate. (b) If multiple GitHub orgs are detected, show a dropdown selector for the user to choose. (c) If no org is detected, show a text input: "Enter your GitHub organization name" with a note: "Find this at github.com/orgs/YOUR-ORG/repositories". The generated link always opens to the org-level webhook creation page. Never fall back to personal settings (`github.com/settings/hooks/new`) as this would configure webhooks for personal repos only, not org repos.
- Tip callout: "Configure this at the organization level to cover all repositories automatically. If your repos belong to a GitHub organization, use Organization Settings, not your personal settings."
- Callout: "This webhook is for policy enforcement. It is separate from rule webhooks."
- Back + "I've configured this" buttons

**Step 3: Verify Connection**
- Progress bar: 100% filled
- Listening state: pulsing accent dot (pattern from `webhook-listening-indicator.tsx:59-63`) + "Listening for GitHub ping..."
- Polls `apiClient.getPolicyWebhookLastDelivery()` every 3 seconds, max 60 attempts (3 minutes). After max attempts, polling stops and a "Try again" button appears alongside the troubleshooting section. This prevents resource waste from abandoned tabs.
- On ping received: spring animation checkmark (bounce 0.4) + "Connection verified" + "Policy enforcement is now active."
- Progressive troubleshooting (timed disclosure):
  - At 10 seconds: soft note appears: "Usually takes 1-5 seconds..."
  - At 20 seconds: "Taking longer than usual. Make sure you saved the webhook in GitHub."
  - At 30 seconds: full troubleshooting section:
    - "Verify the payload URL matches exactly"
    - "Confirm content type is application/json"
    - "Make sure you selected 'Let me select individual events' and checked 'Pull requests'"
    - "Check the secret has no trailing whitespace"
    - "Didn't receive it? Open your GitHub webhook settings and click 'Redeliver' on the ping event."
  - Step 3 error recovery: If 3 consecutive poll failures occur, show a non-blocking warning: "Connection check temporarily failed. We'll keep trying." with a manual "Check Now" button.
- "Skip verification — I'll test later" link for advanced users
- Back + "Done" buttons (Done closes panel and refreshes status)

**Wizard abandonment recovery**: If the user closes the wizard at any step (browser tab close, Escape key, click outside), the secret is already generated and stored in the DB. On re-opening the Security tab, the user sees State B (configured state) with the config panel. They can use the Eye/Copy button to retrieve their secret and continue GitHub setup manually. The wizard can be re-opened via the "Re-verify Setup" link in the config panel, which starts at Step 2 (skipping generation).

Animation specs (consistent with existing codebase):
- Progress bar: `transition={{ duration: 0.3, ease: 'easeOut' }}` on width
- Secret reveal: 200ms ease-in-out opacity + translateY(2px)
- Success checkmark: `type: 'spring', bounce: 0.4`
- Panel enter/exit: match existing slide-over pattern from `simulation-panel.tsx`
- List item stagger: `staggerChildren: 0.06` (matches simulation panel)
- **Reduced motion**: All animations respect `useReducedMotion()` from Framer Motion (pattern established in `simulation-panel.tsx:4,185`). When `prefers-reduced-motion` is active: progress bar changes width instantly, success checkmark appears without spring, listening dot is static (no scale/opacity animation), panel transitions are instant (opacity only, no slide). Wrap all animation variants in `reducedMotion ? { duration: 0 } : { ... }` pattern.
- **Keyboard accessibility**: Focus traps inside the slide-over panel when open (reuse focus trap from `simulation-panel.tsx:276` or use `@radix-ui/react-focus-scope`). Escape closes the panel (triggers abandonment recovery). Tab order follows visual order within each step. On close, return focus to the "Set Up Webhook" trigger button. Copy buttons announce "Copied to clipboard" to screen readers via an `aria-live="polite"` region. Progress bar uses `role="progressbar"` with `aria-valuenow` (33/66/100) and `aria-label="Setup progress"`.
- **Touch targets**: All icon buttons (copy, reveal, rotate) are minimum 44x44pt for mobile accessibility.

#### 3.5 API Endpoints for Secret Management
The `GET /api/policy-webhooks/secret` and `DELETE /api/policy-webhooks/secret` endpoints are defined in the Phase 2 endpoint table. They support the config panel's reveal/copy button and the "Disable Verification" escape hatch respectively.

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- Security tab renders empty state when no secret
- Security tab renders config panel when secret exists
- Setup wizard: Step 1 disables Continue until Copy clicked
- Setup wizard: Step 2 shows correct webhook URL with orgId
- Setup wizard: Step 3 polls and transitions to success on delivery

### Success Criteria

#### Automated Verification:
- [x] TypeScript compiles
- [ ] Lint passes
- [ ] Component unit tests pass

#### Manual Verification:
- [ ] Security tab appears between Notifications and API in settings
- [ ] Empty state renders with gradient glow and CTA
- [ ] Setup wizard opens as slide-over panel
- [ ] Step 1: secret generates, shows once, copy works, Continue enables
- [ ] Step 2: all fields copyable, GitHub link opens correct page
- [ ] Step 3: listening indicator pulses, detects ping, shows success
- [ ] After completion, Security tab shows configured state
- [ ] Mobile: horizontal tab scroll includes Security tab

---

## Phase 4: Frontend — Monitoring, Rotation, Error States, Policies Integration

### Overview
Build the activity log, rotation flow, error state banners, and integrate webhook health into the policies page.

### Implementation

#### 4.1 Activity Log Component
**File**: `apps/web/src/components/settings/policy-webhook-activity.tsx` (NEW)

Full-page activity view (accessible from "View Activity Log" link in Security tab config panel and from "View all deliveries" link).

**Layout:**
1. **KPI cards row** (4 cards): Deliveries / Success Rate / Failed / Avg Time
   - Each card shows: primary value (large, content-primary) + trend arrow (up/down, small, success/danger colored) with percentage change vs previous period + "vs last week" label (2xs, content-tertiary)
   - Embed a tiny 7-point sparkline inside each card (pattern from `MiniSparkline` in `connected-card.tsx:33-54`)
   - Pattern: similar to analytics cards already in the codebase

2. **Sparkline chart**: 7-day delivery volume bar (reuse `MiniSparkline` from `connected-card.tsx:33-54` but wider)

3. **Filter bar**: Status filter dropdown (All / Accepted / Rejected / Rate Limited / Duplicate) + Event filter + Date range

4. **Delivery list**: Paginated table with expandable rows (pattern from `webhook-delivery-log.tsx:74-185`)
   - Each row: status dot (green/red/amber) + status code + event.action + repo + PR# + relative time
   - Expanded view: signature validation result, reject reason (with contextual help text), source IP (first 2 octets only per existing pattern at `webhook-delivery-log.tsx:118`), delivery ID
   - For rejected deliveries: specific help text per reject reason (pattern from `webhook-delivery-log.tsx:21-25`)
     - `signature_invalid`: "Signature verification failed. Verify the webhook secret in GitHub matches the one shown in TinyOps settings."
     - `signature_missing`: "No signature header was included. Ensure you entered the webhook secret when configuring the webhook in GitHub."
     - `rate_limited`: "Too many requests. GitHub will automatically retry this delivery."
     - `payload_too_large`: "The webhook payload exceeded the 256KB limit."
   - "Re-verify Secret Setup" link on signature failures → opens setup wizard at Step 3 (verify connection) with troubleshooting section immediately visible. For rotation contexts where the user needs to reconfigure GitHub, the link goes to Step 2 instead.

5. **Pagination**: "Show more" button (same pattern as `webhook-delivery-log.tsx:174-182`)

6. **Retention notice**: Subtle footer below the delivery list: "Delivery history is retained for 30 days." If the user's date range filter extends beyond 30 days, show an inline note: "Records older than 30 days are automatically cleared."

7. **Empty state** (zero deliveries, secret configured): Centered text: "No deliveries yet. When GitHub sends webhook events for your pull requests, they will appear here." With secondary note: "Ping events from the setup wizard are also logged here." KPI cards show "0" values. Sparkline is hidden until >= 2 data points (matching the `MiniSparkline` guard: `if (data.length === 0) return null`).

Data fetching: `apiClient.getPolicyWebhookDeliveries(limit, offset)` + `apiClient.getPolicyWebhookDeliveryStats()`

**Loading state**: 4 KPI card skeletons (h-16 each) + 5 delivery row skeletons with staggered shimmer. Use existing `<Skeleton>` component.

**Mobile responsiveness** (below `md` breakpoint):
- KPI cards: 2x2 grid (not 4-across)
- Filter bar: stacked vertically (status dropdown full-width, date picker below)
- Delivery list: switch from grid to stacked card layout. Each card shows: status dot + event type on first line, repo + relative time on second line, expand chevron. Remove source IP column on mobile.
- Sparkline: full-width, 48px height
- Pagination button: full-width

**Real-time updates**: When the activity log is open, poll the lightweight `GET /deliveries/last` endpoint every 10 seconds via `usePoll` (from `apps/web/src/hooks/use-poll.ts`). Compare the returned `receivedAt` against the most recent record in the current view. When a newer delivery is detected, show an inline "New deliveries available" link at the top of the list that refetches the full list at offset 0 on click. This avoids re-fetching paginated data on every poll cycle and prevents pagination state resets. Do not auto-refresh the list (prevents jarring layout shifts while the user is reading).

#### 4.2 Rotation Flow
**File**: `apps/web/src/components/settings/policy-webhook-config.tsx` (extend)

When user clicks Rotate button on the signing secret field:

- Inline expansion (not modal) below the secret field (pattern from `webhook-url-display.tsx:96-118`)
- Warning heading: "Rotate Signing Secret"
- Explanation: "A new secret will be generated immediately. The current secret will remain valid for:"
- Grace period selector (radio buttons with help text per option):
  - 1 hour — "Use if you can update GitHub immediately"
  - 24 hours (recommended, pre-selected) — "Standard window for most teams"
  - 72 hours — "Use if multiple people need to coordinate the change"
- Explanation: "During this grace period, GitHub can send webhooks signed with either the old or new secret. Update your GitHub webhook settings with the new secret before the grace period expires."
- Cancel + "Rotate Secret" buttons
- After rotation: show new secret in "shown once" pattern with copy confirmation
- Countdown badge next to secret field: "Previous secret valid for 23h 41m" (live updating with `useEffect` + `setInterval` at 1-minute ticks, matching the pattern at `webhook-listening-indicator.tsx:38-44`)
- Countdown badge color escalation: neutral (>12h remaining) → amber/warning (4-12h) → red/danger (<4h) with subtle pulse
- **Expiry notification**: When grace period has <2 hours remaining, create an in-app notification: "Your previous webhook secret expires in less than 2 hours. If you haven't updated the secret in GitHub, deliveries signed with the old secret will be rejected." Link to `/settings?tab=security`.
- After grace period expires: badge disappears, previous secret no longer accepted

#### 4.6 Disable Verification Flow
**File**: `apps/web/src/components/settings/policy-webhook-config.tsx` (extend)

When user clicks Delete button on the signing secret field:

- Confirmation dialog (modal, not inline): "Disable Webhook Signature Verification?"
- Warning text (danger background tint): "This will delete your signing secret and accept all incoming webhooks without authentication. Any caller will be able to trigger policy evaluations on your PRs. This action is owner-only and audit-logged."
- Type-to-confirm: user must type "disable" to enable the confirm button (prevents accidental clicks)
- Cancel + "Disable Verification" (danger variant) buttons
- On confirm: calls `DELETE /api/policy-webhooks/secret`, refreshes status, shows toast: "Signature verification disabled."
- The Security tab returns to the empty state (State A) with the "Set Up Webhook" CTA.

This is the emergency escape hatch for users who misconfigure their webhook secret and need to revert to the unsigned state. Owner-only to prevent unauthorized downgrade of security posture.

**Backend behavior**: `DELETE /secret` sets `policyWebhookSecret`, `previousPolicyWebhookSecret`, `previousPolicySecretExpiresAt`, `policySecretConfiguredAt`, and `policySignatureEnforcedAt` all to null. This returns the org to the "no secret, no enforcement" migration state.

#### 4.3 Error State Banners

**In Security Tab** (`security-tab.tsx`):

1. **Signature failure alert** (when 3+ failures in last hour):
   - Amber background tint card
   - "Webhook signature failures detected"
   - "3 deliveries failed signature verification in the last hour. This could indicate a misconfigured secret or unauthorized access attempts."
   - Actions: "View Failed Deliveries" + "Re-verify Setup" + "Dismiss"
   - Dismissible but re-appears if failures continue

2. **Secret expired state** (when grace period ended):
   - Info card: "Previous secret expired. Only the current secret is now valid."
   - "If you haven't updated GitHub yet, deliveries signed with the old secret will be rejected."
   - Action: "Regenerate and start over"

3. **No secret configured warning** (only if org has active policies):
   - Red/danger background tint
   - "Webhook signature verification is not configured"
   - "Your policy webhook endpoint is currently accepting requests without verifying their origin."
   - CTA: "Set Up Now"

**In Policies Page** (integration):

#### 4.4 Policies Page Banner
**File**: Find the policies list page component
**Changes**: Add a banner when webhook is not configured but org has active policies

- Fetch `apiClient.getPolicyWebhookStatus()` on mount
- If `!status.hasSecret` and policies exist: show amber banner at top of page
- Text: "Webhook signature verification is not configured. Policy evaluations are accepted without authentication."
- Action: "Configure in Settings" → links to `/settings?tab=security`
- Dismissible per session using `sessionStorage` (key: `tinyops:webhook-banner-dismissed`). Re-appears on new browser sessions as a gentle reminder. Cleared entirely once webhook is configured.

#### 4.5 Webhook Health in Policies List
**File**: Policies list page component
**Changes**: Add mini health indicator

- If webhook status is loaded and has recent activity: show a small status indicator in the page header area
- Green dot + "Webhook active" if last delivery < 1 hour ago
- Amber dot + "No recent activity" if last delivery > 24 hours ago
- No indicator if webhook not configured (banner handles that)

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- Activity log: renders loading skeletons while fetching
- Activity log: renders KPI cards with correct values and trend arrows
- Activity log: expandable rows show/hide detail
- Activity log: filters update query
- Activity log: mobile layout uses stacked cards below md breakpoint
- Activity log: "New deliveries available" link appears when poll detects new records
- Rotation: grace period selector changes hours value, shows per-option help text
- Rotation: countdown badge updates, changes color at 12h/4h thresholds
- Rotation: expiry notification created when <2h remaining
- Disable verification: confirmation dialog requires typing "disable"
- Disable verification: calls DELETE /secret and returns to empty state
- Banners: signature failure banner appears at 3+ failures
- Banners: policies page banner appears when no secret + active policies
- Banners: policies page banner uses sessionStorage, re-appears on new session

### Success Criteria

#### Automated Verification:
- [x] TypeScript compiles
- [ ] Lint passes
- [ ] Component tests pass

#### Manual Verification:
- [ ] Activity log shows delivery history with correct status colors
- [ ] Expanding a failed delivery shows contextual help text
- [ ] Rotation flow: generates new secret, shows countdown, accepts both secrets during grace
- [ ] Signature failure banner appears after 3+ failures
- [ ] Policies page shows warning banner when webhook not configured
- [ ] Dismissing banner persists for session
- [ ] All animations smooth (status pulse, sparkline, expandable rows)

---

## Phase 5: Migration Rollout

### Overview
Implement a 2-phase migration rollout so existing orgs with unsigned webhooks aren't immediately broken.

### Implementation

#### 5.1 Phase 1 Behavior (Accept Unsigned — Default on Deploy)
Already implemented in Phase 1 controller rewrite: when `policyWebhookSecret` is null for an org, the controller accepts unsigned requests but logs them with `signatureValid: 'unconfigured'`.

This is the behavior on initial deploy. No additional code needed — the absence of a secret is the trigger.

#### 5.2 Controller Enforcement Logic
Already implemented in Phase 1.6 pseudocode (step 6). The `policySignatureEnforcedAt` column (added in Phase 1.1 migration) controls the transition. When a secret is generated via the setup wizard, `policySecretConfiguredAt` is set. When Phase 2 enforcement is activated (5.6), `policySignatureEnforcedAt` is set. The controller checks both fields to determine behavior.

#### 5.4 In-App Notification for Existing Orgs
**File**: Backend notification service
**Changes**: When deploying, existing orgs with active policies but no webhook secret should receive an in-app notification:

- Category: `security`
- Severity: `warning`
- Title: "Action required: Secure your policy webhook"
- Body: "Your policy evaluations are running without webhook signature verification. Set up a signing secret to prevent unauthorized access."
- Action URL: `/settings?tab=security`

This can be triggered by a one-time migration script or by checking on first policy evaluation after deploy.

#### 5.5 Deprecation Response Header
**File**: `apps/api/src/modules/policies/policy-webhook.controller.ts`
**Changes**: When processing an unsigned request for an org without a secret:

Add response header: `X-TinyOps-Signature-Warning: unsigned-accepted`

GitHub shows response headers in the webhook delivery detail, so admins checking GitHub will see this warning.

#### 5.6 Phase 2 Enforcement (Future — Controlled Separately)
After sufficient time (2-4 weeks), orgs that still haven't configured secrets can be transitioned:

- A scheduled job or manual admin action sets `policySignatureEnforcedAt` for orgs with active policies
- After this, unsigned requests are rejected
- This step is deliberately manual/scheduled, not automatic on deploy

No code needed now — Phase 1's controller logic already handles the `policySignatureEnforcedAt` check. The enforcement transition is an ops decision, not a code change.

### Tests (write alongside implementation — TDD)

#### Unit Tests:
- Controller accepts unsigned when no secret and no enforcement date
- Controller rejects unsigned when enforcement date is set
- Controller adds deprecation header for unsigned accepted requests
- Notification is created for orgs with policies but no secret

### Success Criteria

#### Automated Verification:
- [x] Migration applies cleanly (migration generated: 0024_youthful_norman_osborn.sql)
- [ ] All existing controller tests still pass
- [ ] New enforcement tests pass

#### Manual Verification:
- [ ] Existing orgs can still receive webhooks after deploy (no secret = accepted)
- [ ] Response includes `X-TinyOps-Signature-Warning` header for unsigned
- [ ] After generating secret, unsigned requests are rejected
- [ ] In-app notification appears for orgs needing setup
- [ ] GitHub webhook delivery detail shows the warning header

---

## Testing Strategy

Tests follow TDD — written alongside or before implementation, not after. Each phase includes its own test specifications above.

**Testing pyramid:**
- **Unit tests** (majority): Service methods, controller logic, component rendering
- **Integration tests** (some): Full request flow with HMAC computation, database persistence
- **Manual tests** (UI flows): Setup wizard end-to-end, rotation, activity log

**Key test scenarios across phases:**
1. Fail-closed: no secret configured + enforcement enabled → 401
2. Fail-open (migration): no secret + no enforcement → 200 with warning
3. Valid signature → 200
4. Invalid signature → 401
5. Previous secret within grace → 200
6. Previous secret expired → 401
7. Rate limit exceeded → 429
8. Payload too large → 413
9. Duplicate delivery → 200 with duplicate flag
10. Ping event with valid signature → 200

## Performance Considerations

- **Rate limiting**: Redis Lua script is O(1), no performance concern
- **Encryption/decryption**: AES-256-GCM is fast; the `getDecryptedSecret()` call per webhook is negligible compared to the policy evaluation cost
- **Delivery logging**: INSERT per webhook is lightweight; add index on (orgId, receivedAt) for query performance. **Retention**: Add a **separate** scheduled cleanup job (daily cron or on-demand) that deletes delivery records older than 30 days from the `policy_webhook_deliveries` table. This MUST be a distinct worker task from the existing `webhook_deliveries` cleanup at `worker-main.ts:279-286` which uses a 7-day threshold on a different table. Reusing the existing cleanup would apply the wrong retention period. The cleanup query: `DELETE FROM policy_webhook_deliveries WHERE received_at < NOW() - INTERVAL '30 days'`. Run in batches of 1000 to avoid long locks.
- **Deduplication**: Redis SETEX with 10-min TTL; bounded memory usage
- **Sparkline data**: Aggregate query on deliveries table with date grouping; cache in Redis for 5 minutes if needed
- **ENCRYPTION_KEY dependency**: All webhook secrets are encrypted with the `ENCRYPTION_KEY` env var (AES-256-GCM via `credential-encryption.ts`). If this key is rotated or lost, all secrets become unrecoverable. This is a pre-existing systemic concern (affects GitHub PATs too), not specific to this feature. Mitigations: (a) Add a startup health check in `PolicyWebhookService` that attempts to decrypt one secret on init and logs CRITICAL if it fails. (b) In the delivery log, when decryption fails, log the delivery with `signatureValid: 'decryption_error'` and return 500 instead of 401 (so the user sees "Internal error" rather than "Invalid signature"). (c) Document `ENCRYPTION_KEY` backup requirements in ops runbook.

## Migration Notes

1. **Drizzle migration**: Generate SQL file with `drizzle-kit generate`, apply with `db:migrate`. Never use `push`.
2. **New columns are nullable**: No backfill needed — null means "not configured yet"
3. **Existing orgs**: Continue working immediately after deploy (unsigned accepted)
4. **Secret generation is user-initiated**: No automatic secret generation — users must go through setup wizard
5. **Phase 2 enforcement**: Triggered manually after 2-4 weeks, not automatic

## References

- Original issue: GitHub Issue #201
- Business review: conducted 2026-05-02 (P0 priority, fix-today urgency)
- UX review: conducted 2026-05-02 (6 screens designed, Stripe/Vercel/GitHub/Svix inspiration)
- Consumer review: conducted 2026-05-02 (migration path, error codes, health visibility)
- Existing webhook patterns: `apps/api/src/modules/webhooks/webhook.service.ts`
- Rate limiter: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Encryption: `apps/api/src/modules/integrations/credential-encryption.ts`
- Secret rotation: `apps/api/src/modules/rules/rules.service.ts:312-320`
- Settings page: `apps/web/src/app/(dashboard)/settings/page.tsx`
- Webhook URL display: `apps/web/src/components/rules/webhook-url-display.tsx`
- API key "shown once" pattern: `apps/web/src/components/settings/api-key-manager.tsx:96-120`
- Delivery log: `apps/web/src/components/rules/webhook-delivery-log.tsx`
- Listening indicator: `apps/web/src/components/rules/webhook-listening-indicator.tsx`
