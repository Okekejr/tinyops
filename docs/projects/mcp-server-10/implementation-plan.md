## AI Context Summary

- **Purpose**: Build TinyOps MCP server with API key infrastructure, enabling AI agents to interact with rules, executions, and integrations via the Model Context Protocol
- **Use When**: Implementing issue #10 — MCP server, API key system, dashboard UI
- **Key Components**: packages/mcp-server, packages/db (api_keys table), apps/api (ApiKeyGuard, MCP endpoints), apps/web (API key management UI), packages/shared (MCP types/constants)
- **Critical Dependencies**: @modelcontextprotocol/sdk, existing RulesService, ExecutionsService, IntegrationsService, AuditWriterService, credential-encryption module
- **Common Patterns**: NestJS guards (JwtGuard pattern), Drizzle ORM schema, Zod validation, AuditInterceptor, BoundedMap rate limiting
- **Related Files**: packages/db/src/schema/rules.ts, apps/api/src/modules/auth/guards/jwt.guard.ts, apps/api/src/common/interceptors/audit.interceptor.ts, apps/web/src/components/settings/api-key-manager.tsx, packages/shared/src/constants/limits.ts

# TinyOps MCP Server Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1, 2, and 3

## Overview

Build a TinyOps MCP server that exposes core platform capabilities (rules, executions, integrations) as MCP tools, allowing AI agents (Claude Code, Cursor, VS Code) to interact with TinyOps programmatically. This requires:

1. **Phase 1**: API key infrastructure (DB schema, generation, hashing, validation guard, rate limiting)
2. **Phase 2**: MCP server package with 12 tools (5 read + 7 write with guardrails) via stdio transport
3. **Phase 3**: Dashboard UI for API key management and MCP connection setup

The plan incorporates all findings from Business, UX, and Consumer Advocate reviews, plus four rounds of Senior, Consumer, UX, and Validate reviews: scoped-down tool count, shadow-mode enforcement, structured errors, audit attribution, confirmation for destructive actions, read-first design philosophy, and proper NestJS guard architecture.

## Current State Analysis

### What Exists:
- **Auth system**: JWT-only via `JwtGuard` (`apps/api/src/modules/auth/guards/jwt.guard.ts:34-179`). Bearer token → HS256 verify → `{ userId, orgId, orgRole, sid? }`
- **Services ready to wrap**: `RulesService.create/update/delete/findByOrg/setMode`, `ExecutionsService.findByOrgId/findById/countToday`, `IntegrationsService.listByOrg/getChecks/getActions`
- **Audit system**: `AuditInterceptor` + `AuditWriterService` captures orgId, actorId, action, resourceType, metadata
- **Rate limiting**: Per-rule webhook rate limiter with Redis + in-memory fallback (`webhook-rate-limiter.ts`)
- **Plan limits**: `PLAN_LIMITS` in `packages/shared/src/constants/limits.ts` defines per-tier caps
- **Shared schemas**: Zod schemas for rules, integrations, operators in `packages/shared/src/validation/`
- **API key UI**: Placeholder "Coming Soon" component (`apps/web/src/components/settings/api-key-manager.tsx`)

### What's Missing (Prerequisites):
- No `api_keys` database table
- No `ApiKeyGuard` (only JWT auth exists)
- No key generation, hashing, or scoping logic
- No per-key rate limiting infrastructure
- No MCP server package
- No audit attribution for non-user actors (API keys)
- `@modelcontextprotocol/sdk` is NOT in the lockfile — must be installed fresh

### Key Discoveries:
- `RulesService.create()` already enforces shadow mode for `callerRole === 'member'` (`rules.service.ts:149`) — extend this pattern for MCP
- `AuditWriterService.write()` accepts `actorId` as `uuid` type with FK to `users.id` — API keys cannot use fake IDs here; must pass `null` and store key ID in metadata
- `JwtGuard` is registered as global `APP_GUARD` in `app.module.ts:89` — MCP controller MUST use `@Public()` class decorator to bypass it, then rely on controller-level `ApiKeyGuard`
- `BoundedMap` requires options object `{ maxSize, ttlMs, mode, name }` — NOT a simple numeric argument
- Redis injection uses `@Inject('REDIS') private readonly redis: IORedis | null` (nullable, no `@InjectRedis` decorator exists)
- Existing `connectIntegrationSchema` validates OAuth credentials — `connect_integration` is indeed architecturally incompatible with API keys (OAuth flow requires browser)
- `IntegrationsService.getChecks(provider)` and `getActions(provider)` are already public endpoints with caching — perfect for MCP resources

## What We're NOT Doing

- `connect_integration` / `disconnect_integration` MCP tools (OAuth requires browser redirects)
- HTTP/SSE remote transport (stdio covers Claude Code, Cursor, VS Code, Claude Desktop)
- CLI tool (`npx tinyops rules list` is a different product)
- IP allowlisting (deferred feature after adoption validation)
- Analytics/tracking for setup funnel (deferred to post-launch iteration)
- Real-time rate limit consumption display in dashboard (requires new JWT-authenticated endpoint — post-launch)
- `test_rule` with mockValue parameter (dry-run with simulated data — post-launch)
- `list_integrations` MCP tool (connected providers visible via tinyops://providers resource — tool deferred)
- Auto-promote option for admin-scoped keys (would bypass shadow safety — evaluate after adoption data)

## Implementation Approach

**Read-first, shadow-write design**: The most compelling MCP use case is "explain what happened" (querying rules/executions from within an AI coding session), not remote CRUD. We ship 5 read tools + 6 write tools (with safety guardrails) to prove the thesis.

**Safety-first writes**: All rule creation via MCP starts in shadow mode. Destructive actions (delete) require confirmation tokens. Promotion to live requires explicit `promote_rule` call. All MCP actions get audit-attributed via metadata (API key ID stored in audit `metadata.apiKeyId` since `actorId` column has UUID FK constraint to users table).

**NestJS guard architecture**: The MCP controller uses `@Public()` class-level decorator to bypass the global `JwtGuard` (registered as `APP_GUARD` in `app.module.ts:89`), then applies `ApiKeyGuard` at controller level for API key authentication. This follows the same pattern used by `HealthController` and public billing endpoints.

**Architectural pattern**: New `packages/mcp-server/` package imports `@tinyops/shared` for types/schemas. The MCP server connects to the TinyOps API via HTTP (reusing existing endpoints + new API-key-authenticated endpoints), NOT by directly importing service classes. This keeps the MCP server deployable independently. The package is published to npm as `@tinyops/mcp-server` (public, scoped) to enable `npx @tinyops/mcp-server` usage in setup guides.

---

## Phase 1: API Key Infrastructure

### Overview
Build the complete API key system: database schema, generation/hashing, validation guard, scoping, per-key rate limiting, and audit integration.

### Implementation:

#### 1. Database Schema — `api_keys` table
**File**: `packages/db/src/schema/api-keys.ts` (NEW)

```typescript
import { pgTable, uuid, varchar, text, timestamp, integer, index, jsonb } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations';
import { users } from './users';

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 100 }).notNull(),
    description: text('description'),
    prefix: varchar('prefix', { length: 12 }).notNull(), // "to_live_xxxx" visible portion
    keyHash: varchar('key_hash', { length: 128 }).notNull(), // SHA-256 hash of full key
    scope: varchar('scope', { length: 10 }).notNull(), // 'read' | 'write' | 'admin'
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    rateLimit: integer('rate_limit'), // per-minute override (null = use plan default)
    metadata: jsonb('metadata').$type<{ clientName?: string; createdVia?: string }>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index('idx_api_keys_org').on(table.orgId),
    index('idx_api_keys_hash').on(table.keyHash), // Critical: hot-path lookup for every MCP request
    index('idx_api_keys_prefix').on(table.prefix),
    index('idx_api_keys_org_active')
      .on(table.orgId)
      .where(sql`${table.revokedAt} IS NULL`),
  ],
);
```

**File**: `packages/db/src/schema/index.ts` — Export new table

Add `export * from './api-keys';` to the barrel export.

#### 2. Error Codes and Barrel Exports (IMPLEMENT FIRST — prerequisite for all guard/service code)
**File**: `packages/shared/src/constants/error-codes.ts` (MODIFY)

**HARD PREREQUISITE**: These error codes must be added before ApiKeyGuard or McpController code is written, since `AppException` requires `code: ErrorCode` (strict type). Without these codes, TypeScript will reject all `throw new AppException(...)` calls in the new modules.

Add four new error codes to the `ErrorCode` const object:

```typescript
// Add to the ErrorCode object:
API_KEY_INVALID: 'API_KEY_INVALID',
SCOPE_INSUFFICIENT: 'SCOPE_INSUFFICIENT',
API_KEY_EXPIRED: 'API_KEY_EXPIRED',
API_KEY_REVOKED: 'API_KEY_REVOKED',
```

**File**: `packages/shared/src/constants/error-actions.ts` (MODIFY)

Add corresponding actions:

```typescript
// Add to ERROR_ACTION_MAP:
API_KEY_INVALID: 'show_message',
SCOPE_INSUFFICIENT: 'show_message',
API_KEY_EXPIRED: 'show_message',
API_KEY_REVOKED: 'show_message',
```

**File**: `packages/shared/src/index.ts` (MODIFY)

Add barrel exports for new files:

```typescript
export * from './types/api-key';
export * from './validation/api-key-schema';
```

#### 3. Shared Types and Constants
**File**: `packages/shared/src/types/api-key.ts` (NEW)

```typescript
/**
 * Scope naming rationale:
 * - "read" = can query rules/executions/integrations, cannot modify anything
 * - "write" = can create/update rules (always shadow), test, validate — the standard MCP scope
 * - "admin" = full org control including team/billing — rarely needed for MCP
 *
 * UI labels show descriptive names: "Read Only", "Read + Write (Recommended)", "Full Access"
 * API/code uses short names for brevity in headers and storage.
 */
export type ApiKeyScope = 'read' | 'write' | 'admin';

export interface ApiKey {
  id: string;
  orgId: string;
  createdBy: string | null;
  name: string;
  description: string | null;
  prefix: string;
  scope: ApiKeyScope;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  rateLimit: number | null;
  createdAt: string;
}

export interface CreateApiKeyInput {
  name: string;
  description?: string;
  scope: ApiKeyScope;
  expiresInDays?: number | null; // null = never
  rateLimit?: number | null;
}

export interface ApiKeyCreatedResponse {
  id: string;
  name: string;
  prefix: string;
  scope: ApiKeyScope;
  key: string; // Full key — shown ONCE
  expiresAt: string | null;
  createdAt: string;
}
```

**File**: `packages/shared/src/validation/api-key-schema.ts` (NEW)

```typescript
import { z } from 'zod';

export const apiKeyScopeEnum = z.enum(['read', 'write', 'admin']);

export const createApiKeySchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  scope: apiKeyScopeEnum,
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  rateLimit: z.number().int().min(10).max(10000).nullable().optional(),
});

export const rotateApiKeySchema = z.object({
  gracePeriodHours: z.number().int().min(0).max(168).default(24),
});
```

**File**: `packages/shared/src/constants/limits.ts` — Add MCP limits to PLAN_LIMITS

Add new fields directly to the `PLAN_LIMITS` object literal (since it uses `as const`, new fields are automatically part of the inferred type — no cast needed):

```typescript
// In packages/shared/src/constants/limits.ts, add to each tier object:
free: { ..., maxApiKeys: 2, maxApiCallsPerMinute: 60 },    // 60 not 30 — MCP clients are chatty
pro: { ..., maxApiKeys: 10, maxApiCallsPerMinute: 120 },
team: { ..., maxApiKeys: -1, maxApiCallsPerMinute: 300 },
business: { ..., maxApiKeys: -1, maxApiCallsPerMinute: -1 },
```

Note: Free tier uses 60/min (not 30) because a single MCP interaction (list rules + read details + check executions) uses 3-5 API calls. 30/min would exhaust in under 2 minutes of normal use, making MCP unusable on free tier and killing adoption.

#### 3. API Key Service
**File**: `apps/api/src/modules/api-keys/api-keys.service.ts` (NEW)

```typescript
import { Injectable, HttpStatus } from '@nestjs/common';
import { getDb, apiKeys } from '@tinyops/db';
import { eq, and, isNull, desc, sql } from 'drizzle-orm';
import { randomBytes, createHash } from 'crypto';
import { AppException } from '../../common/app-exception';
import { PLAN_LIMITS, type PlanType, type ApiKeyScope } from '@tinyops/shared';
import { logger } from '../../common/logger';

const KEY_PREFIX = 'to_live_';

@Injectable()
export class ApiKeysService {
  generateKey(): { fullKey: string; prefix: string; hash: string } {
    const raw = randomBytes(32).toString('hex'); // 64 chars
    const fullKey = `${KEY_PREFIX}${raw}`;
    const prefix = `${KEY_PREFIX}${raw.slice(0, 4)}`;
    const hash = createHash('sha256').update(fullKey).digest('hex');
    return { fullKey, prefix, hash };
  }

  async create(orgId: string, userId: string, input: { name: string; description?: string; scope: ApiKeyScope; expiresInDays?: number | null; rateLimit?: number | null }, orgPlan: PlanType) {
    await this.enforceKeyLimit(orgId, orgPlan);

    const { fullKey, prefix, hash } = this.generateKey();
    const db = getDb();

    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const [created] = await db.insert(apiKeys).values({
      orgId,
      createdBy: userId,
      name: input.name,
      description: input.description ?? null,
      prefix,
      keyHash: hash,
      scope: input.scope,
      expiresAt,
      rateLimit: input.rateLimit ?? null,
    }).returning();

    return { ...created, key: fullKey };
  }

  async validateKey(key: string): Promise<{ id: string; orgId: string; scope: ApiKeyScope; rateLimit: number | null; rejected?: 'expired' | 'revoked' } | null> {
    if (!key.startsWith(KEY_PREFIX)) return null;
    if (!/^to_live_[a-f0-9]{64}$/.test(key)) return null;

    const hash = createHash('sha256').update(key).digest('hex');
    const db = getDb();

    const [found] = await db
      .select({
        id: apiKeys.id,
        orgId: apiKeys.orgId,
        scope: apiKeys.scope,
        rateLimit: apiKeys.rateLimit,
        expiresAt: apiKeys.expiresAt,
        revokedAt: apiKeys.revokedAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, hash))
      .limit(1);

    if (!found) return null;
    if (found.revokedAt) return { id: found.id, orgId: found.orgId, scope: found.scope as ApiKeyScope, rateLimit: found.rateLimit, rejected: 'revoked' };
    if (found.expiresAt && found.expiresAt < new Date()) return { id: found.id, orgId: found.orgId, scope: found.scope as ApiKeyScope, rateLimit: found.rateLimit, rejected: 'expired' };

    // Update lastUsedAt (fire-and-forget, non-blocking)
    void db.update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, found.id))
      .catch((err) => logger.error({ err, keyId: found.id }, 'Failed to update lastUsedAt'));

    return { id: found.id, orgId: found.orgId, scope: found.scope as ApiKeyScope, rateLimit: found.rateLimit };
  }

  async listByOrg(orgId: string) {
    const db = getDb();
    return db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        description: apiKeys.description,
        prefix: apiKeys.prefix,
        scope: apiKeys.scope,
        expiresAt: apiKeys.expiresAt,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        rateLimit: apiKeys.rateLimit,
        createdAt: apiKeys.createdAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.orgId, orgId))
      .orderBy(desc(apiKeys.createdAt))
      .limit(50);
  }

  async revoke(id: string, orgId: string) {
    const db = getDb();
    const [revoked] = await db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, orgId), isNull(apiKeys.revokedAt)))
      .returning();

    if (!revoked) {
      throw new AppException({ code: 'NOT_FOUND', message: 'API key not found or already revoked', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    return revoked;
  }

  async rotate(id: string, orgId: string): Promise<{ newKey: string; prefix: string }> {
    const db = getDb();
    const { fullKey, prefix, hash } = this.generateKey();

    const [rotated] = await db
      .update(apiKeys)
      .set({ keyHash: hash, prefix })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, orgId), isNull(apiKeys.revokedAt)))
      .returning();

    if (!rotated) {
      throw new AppException({ code: 'NOT_FOUND', message: 'API key not found or revoked', status: HttpStatus.NOT_FOUND, recoverable: false });
    }

    return { newKey: fullKey, prefix };
  }

  private async enforceKeyLimit(orgId: string, orgPlan: PlanType) {
    const limits = PLAN_LIMITS[orgPlan];
    const maxKeys = limits.maxApiKeys; // Directly accessible — added to PLAN_LIMITS object (as const inference)
    if (maxKeys === -1) return;

    const db = getDb();
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(apiKeys)
      .where(and(eq(apiKeys.orgId, orgId), isNull(apiKeys.revokedAt)));

    if (count >= maxKeys) {
      throw new AppException({
        code: 'PLAN_LIMIT_EXCEEDED',
        message: `You've reached the ${maxKeys} API key limit on the ${orgPlan} plan. Upgrade or revoke existing keys.`,
        status: HttpStatus.FORBIDDEN,
        details: { resource: 'api_keys' },
      });
    }
  }
}
```

#### 4. API Key Guard
**File**: `apps/api/src/modules/auth/guards/api-key.guard.ts` (NEW)

```typescript
import { Injectable, CanActivate, ExecutionContext, HttpStatus } from '@nestjs/common';
import { AppException } from '../../../common/app-exception';
import { ApiKeysService } from '../../api-keys/api-keys.service';
import { ApiKeyRateLimiter } from '../../api-keys/api-key-rate-limiter';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { Request, Response } from 'express';
import type { ApiKeyScope, PlanType } from '@tinyops/shared';

export interface ApiKeyAuthenticatedRequest extends Request {
  apiKey: { id: string; orgId: string; scope: ApiKeyScope; rateLimit: number | null };
  user: { userId: string; orgId: string; orgRole: string };
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly rateLimiter: ApiKeyRateLimiter,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // NOTE: This guard is controller-level only. The MCP controller uses @Public()
    // at class level to bypass the global JwtGuard, then applies this guard.
    const request = context.switchToHttp().getRequest<ApiKeyAuthenticatedRequest>();
    const authHeader = request.headers.authorization;

    if (!authHeader?.startsWith('Bearer to_live_')) {
      throw new AppException({
        code: 'API_KEY_INVALID',
        message: 'Missing or invalid API key. Provide a valid key in the Authorization header.',
        status: HttpStatus.UNAUTHORIZED,
        recoverable: false,
      });
    }

    const key = authHeader.slice(7);
    const validated = await this.apiKeysService.validateKey(key);

    if (!validated) {
      throw new AppException({
        code: 'API_KEY_INVALID',
        message: 'API key not found. Check the key is correct.',
        status: HttpStatus.UNAUTHORIZED,
        recoverable: false,
      });
    }

    if ('rejected' in validated) {
      const code = validated.rejected === 'expired' ? 'API_KEY_EXPIRED' : 'API_KEY_REVOKED';
      const message = validated.rejected === 'expired'
        ? `API key expired. Generate a new key at https://tinyops.cc/settings?tab=api`
        : `API key has been revoked. Generate a new key at https://tinyops.cc/settings?tab=api`;
      throw new AppException({ code, message, status: HttpStatus.UNAUTHORIZED, recoverable: false });
    }

    // Check org deletion status (since @Public() bypasses global OrgDeletionStatusGuard)
    const org = await this.getOrgWithStatus(validated.orgId);
    if (org?.deletionStatus === 'pending_deletion') {
      throw new AppException({
        code: 'ORG_PENDING_DELETION',
        message: 'This organization is pending deletion. API keys are disabled.',
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }

    // Rate limit check (integrated here, not separate guard)
    const orgPlan = (org?.plan ?? 'free') as PlanType;
    const rateResult = await this.rateLimiter.checkLimit(validated.id, orgPlan, validated.rateLimit);
    if (!rateResult.allowed) {
      // Set Retry-After header for HTTP-level backoff (respected by MCP SDK and HTTP clients)
      const response = context.switchToHttp().getResponse();
      response.setHeader('Retry-After', String(rateResult.retryAfterSeconds));
      throw new AppException({
        code: 'RATE_LIMITED',
        message: `Rate limit exceeded. Wait ${rateResult.retryAfterSeconds} seconds then retry this exact call.`,
        status: 429,
        recoverable: true,
        details: { retryAfterSeconds: rateResult.retryAfterSeconds, remaining: 0, action: 'wait_and_retry' },
      });
    }

    // Map API key to request context
    // IMPORTANT: userId is set to the API key's UUID (which IS a valid UUID)
    // This allows existing orgId-based logic to work, but actorId for audit
    // uses null + metadata.apiKeyId pattern (see MCP controller audit decorator)
    request.apiKey = validated;
    request.user = {
      userId: validated.id, // API key UUID — valid for orgId lookups but NOT a real user
      orgId: validated.orgId,
      orgRole: this.scopeToRole(validated.scope),
    };

    return true;
  }

  private scopeToRole(scope: ApiKeyScope): string {
    switch (scope) {
      case 'admin': return 'admin';
      case 'write': return 'member';
      case 'read': return 'member';
    }
  }

  private async getOrgWithStatus(orgId: string): Promise<{ plan: string; deletionStatus: string } | null> {
    const db = getDb();
    const [org] = await db.select({ plan: organizations.plan, deletionStatus: organizations.deletionStatus })
      .from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return org ?? null;
  }
}
```

**Shared OrgPlanService** (eliminates duplication across ApiKeyGuard, McpService, and ApiKeysController):

**File**: `apps/api/src/common/services/org-plan.service.ts` (NEW)

```typescript
import { Injectable } from '@nestjs/common';
import { getDb, organizations } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import type { PlanType } from '@tinyops/shared';

@Injectable()
export class OrgPlanService {
  async getPlan(orgId: string): Promise<PlanType> {
    const db = getDb();
    const [org] = await db.select({ plan: organizations.plan }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return (org?.plan ?? 'free') as PlanType;
  }
}
```

Register in a shared module and inject wherever `getOrgPlan` was previously duplicated (ApiKeyGuard, McpService, ApiKeysController). All three now inject `OrgPlanService` instead of each having their own inline query.

**Guard Architecture Note**: The MCP controller uses `@Public()` at class level. This bypasses:
- Global `JwtGuard` (which would reject API key tokens as invalid JWTs)
- Global `DeletionStatusGuard` (API keys don't have user deletion status)
- Global `OrgDeletionStatusGuard` (checked manually if needed in service layer)

Then `@UseGuards(ApiKeyGuard)` at controller level handles API key auth + rate limiting in a single pass.

#### 5. API Key Rate Limiter
**File**: `apps/api/src/modules/api-keys/api-key-rate-limiter.ts` (NEW)

Pattern follows `webhook-rate-limiter.ts` — Redis primary, in-memory BoundedMap fallback.

```typescript
import { Injectable, Inject } from '@nestjs/common';
import type IORedis from 'ioredis';
import { BoundedMap } from '../../common/bounded-map';
import { PLAN_LIMITS, type PlanType } from '@tinyops/shared';
import { logger } from '../../common/logger';

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number | null;
}

@Injectable()
export class ApiKeyRateLimiter {
  private fallbackMap = new BoundedMap<string, { count: number; windowStart: number }>({
    maxSize: 500,
    ttlMs: 120_000,
    mode: 'count',
    name: 'api-key-rate-fallback',
  });
  private degraded = false;

  constructor(@Inject('REDIS') private readonly redis: IORedis | null) {}

  async checkLimit(keyId: string, orgPlan: PlanType, keyRateLimit: number | null): Promise<RateLimitResult> {
    const maxPerMinute = keyRateLimit ?? PLAN_LIMITS[orgPlan].maxApiCallsPerMinute;
    if (maxPerMinute === -1) return { allowed: true, remaining: -1, retryAfterSeconds: null };

    // If Redis not configured, always use in-memory fallback (fail-closed per QR-005)
    if (!this.redis) {
      return this.checkFallback(keyId, maxPerMinute, 60_000);
    }

    const redisKey = `api_rate:${keyId}`;
    const windowMs = 60_000;

    try {
      // Atomic INCR + conditional PEXPIRE via Lua script (prevents race where TTL never gets set)
      const [count, ttl] = await this.redis.eval(
        `local c = redis.call('INCR', KEYS[1])
         local t = redis.call('PTTL', KEYS[1])
         if t == -1 or t == -2 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) t = tonumber(ARGV[1]) end
         return {c, t}`,
        1, redisKey, windowMs,
      ) as [number, number];

      if (this.degraded) {
        this.degraded = false;
        logger.info({ keyId }, 'API key rate limiter recovered from fallback');
      }

      if (count > maxPerMinute) {
        return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(ttl / 1000) };
      }

      return { allowed: true, remaining: maxPerMinute - count, retryAfterSeconds: null };
    } catch (err) {
      if (!this.degraded) {
        this.degraded = true;
        logger.warn({ err, keyId }, 'API key rate limiter falling back to in-memory');
      }
      return this.checkFallback(keyId, maxPerMinute, windowMs);
    }
  }

  private checkFallback(keyId: string, maxPerMinute: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    const entry = this.fallbackMap.get(keyId);

    if (!entry || now - entry.windowStart > windowMs) {
      this.fallbackMap.set(keyId, { count: 1, windowStart: now });
      return { allowed: true, remaining: maxPerMinute - 1, retryAfterSeconds: null };
    }

    entry.count++;
    if (entry.count > maxPerMinute) {
      const retryMs = windowMs - (now - entry.windowStart);
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(retryMs / 1000) };
    }

    return { allowed: true, remaining: maxPerMinute - entry.count, retryAfterSeconds: null };
  }
}
```

#### 6. API Key Controller
**File**: `apps/api/src/modules/api-keys/api-keys.controller.ts` (NEW)

```typescript
import { Controller, Get, Post, Delete, Param, Body, Req, UseGuards } from '@nestjs/common';
import { type AuthenticatedRequest } from '../auth/guards/jwt.guard';
import { OrgGuard } from '../auth/guards/org.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { ApiKeysService } from './api-keys.service';
import { OrgPlanService } from '../../common/services/org-plan.service';
import { validate } from '../../common/validate';
import { createApiKeySchema } from '@tinyops/shared';

@Controller('api/api-keys')
@UseGuards(OrgGuard, RolesGuard) // JwtGuard is global APP_GUARD — don't double-apply
export class ApiKeysController {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly orgPlanService: OrgPlanService,
  ) {}

  @Get()
  @Roles('owner', 'admin')
  async list(@Req() req: AuthenticatedRequest) {
    return this.apiKeysService.listByOrg(req.user.orgId);
  }

  @Post()
  @Roles('owner', 'admin')
  @Audit({ action: 'api-key.created', resourceType: 'api_key' })
  async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const input = validate(createApiKeySchema, body);
    const plan = await this.orgPlanService.getPlan(req.user.orgId);
    return this.apiKeysService.create(req.user.orgId, req.user.userId, input, plan);
  }

  @Delete(':id')
  @Roles('owner', 'admin')
  @Audit({ action: 'api-key.revoked', resourceType: 'api_key' })
  async revoke(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.apiKeysService.revoke(id, req.user.orgId);
  }

  @Post(':id/rotate')
  @Roles('owner', 'admin')
  @Audit({ action: 'api-key.rotated', resourceType: 'api_key' })
  async rotate(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.apiKeysService.rotate(id, req.user.orgId);
  }

}
```

#### 7. API Key Module
**File**: `apps/api/src/modules/api-keys/api-keys.module.ts` (NEW)

```typescript
import { Module } from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeyRateLimiter } from './api-key-rate-limiter';
import { OrgPlanService } from '../../common/services/org-plan.service';

@Module({
  // RedisModule is @Global() — @Inject('REDIS') works without explicit import (no imports needed)
  controllers: [ApiKeysController],
  providers: [ApiKeysService, ApiKeyRateLimiter, OrgPlanService],
  exports: [ApiKeysService, ApiKeyRateLimiter, OrgPlanService],
})
export class ApiKeysModule {}
```

#### 8. Rules Schema Addition — `source` column
**File**: `packages/db/src/schema/rules.ts` (MODIFY)

Add a nullable `source` varchar column to the existing rules table to track how a rule was created:

```typescript
// Add to the rules table definition, after `updatedBy`:
source: varchar('source', { length: 20 }), // null = dashboard (default), 'mcp' = API/MCP
```

This column enables the dashboard to show "MCP" badges on rules created via the API, and allows filtering rules by creation source. Nullable so existing rules are unaffected (treated as dashboard-created).

#### 9. Migration File
Generate via `drizzle-kit generate` after schema changes. SQL will create:
- `api_keys` table with all columns
- Indexes: `idx_api_keys_org`, `idx_api_keys_hash`, `idx_api_keys_prefix`, `idx_api_keys_org_active`
- New `source` varchar(20) column on `rules` table (nullable, no default)

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `ApiKeysService.generateKey()`: produces valid format `to_live_[hex64]`, prefix is `to_live_[hex4]`, hash is SHA-256
- `ApiKeysService.validateKey()`: returns null for invalid format, null for revoked keys, null for expired keys, valid result for active keys
- `ApiKeysService.create()`: enforces plan limits, returns full key only on creation
- `ApiKeysService.revoke()`: marks key as revoked, throws for non-existent
- `ApiKeyGuard.canActivate()`: passes for valid key, rejects invalid/expired/revoked, maps scope to role correctly
- `ApiKeyRateLimiter.checkLimit()`: allows under limit, rejects over limit, falls back to in-memory on Redis error

#### Integration Tests:
- Full flow: create key → validate → use → revoke → validate fails
- Rate limiting: exhaust limit → next call rejected → wait → allowed again
- Plan limit enforcement: create max keys → next create fails

### Success Criteria:

#### Automated Verification:
- [ ] `pnpm --filter @tinyops/api test` passes with new API key tests
- [x] `pnpm --filter @tinyops/db build` compiles with new schema
- [x] `pnpm --filter @tinyops/shared build` compiles with new types
- [x] TypeScript type-check passes across monorepo
- [ ] ESLint passes (no QR violations)
- [x] Migration SQL file generated successfully

#### Manual Verification:
- [ ] API key endpoints return correct responses via curl/httpie
- [ ] Rate limiting activates when limit exceeded
- [ ] Revoked keys immediately rejected
- [ ] Expired keys rejected after expiry time

---

## Phase 2: MCP Server Package

### Overview
Create `packages/mcp-server/` with 12 MCP tools (5 read + 7 write with guardrails) and 4 MCP resources, using stdio transport.

### Implementation:

#### 1. Package Setup
**File**: `packages/mcp-server/package.json` (NEW)

```json
{
  "name": "@tinyops/mcp-server",
  "version": "0.1.0",
  "type": "module",
  "engines": { "node": ">=18.0.0" },
  "bin": { "tinyops-mcp": "./dist/index.js" },
  "scripts": {
    "build": "tsup src/index.ts --format esm --dts",
    "dev": "tsup src/index.ts --format esm --watch",
    "test": "vitest run"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.18.0",
    "@tinyops/shared": "workspace:*",
    "zod": "^3.23.0"
  },
  "devDependencies": {
    "tsup": "^8.0.0",
    "typescript": "^5.5.0",
    "vitest": "^2.0.0"
  }
}
```

Note: Package is NOT `"private": true` — it will be published to npm as `@tinyops/mcp-server` (public, scoped) to enable `npx @tinyops/mcp-server` in setup guides. The SDK version should be verified against latest at implementation time (`pnpm add @modelcontextprotocol/sdk@latest`).

**File**: `packages/mcp-server/tsconfig.json` (NEW)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "outDir": "./dist",
    "rootDir": "./src",
    "declaration": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*"]
}
```

#### 2. MCP Server Entry Point
**File**: `packages/mcp-server/src/index.ts` (NEW)

```typescript
#!/usr/bin/env node

// Runtime Node.js version check (top-level await requires Node 18+)
const [major] = process.versions.node.split('.').map(Number);
if (major < 18) {
  console.error(`Error: TinyOps MCP server requires Node.js 18 or later.\nYou have Node.js ${process.version}. Please upgrade: https://nodejs.org`);
  process.exit(1);
}

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerTools } from './tools/index.js';
import { registerResources } from './resources/index.js';
import { TinyOpsClient } from './client.js';

const apiKey = process.env.TINYOPS_API_KEY;
const apiUrl = process.env.TINYOPS_API_URL ?? 'https://api.tinyops.cc';

if (!apiKey) {
  console.error(`Error: TINYOPS_API_KEY environment variable is required.

Get your API key at: https://tinyops.cc/settings?tab=api

Then configure it:
  export TINYOPS_API_KEY="to_live_..."
`);
  process.exit(1);
}

if (!/^to_live_[a-f0-9]{64}$/.test(apiKey)) {
  console.error(`Error: TINYOPS_API_KEY format is invalid.
Expected format: to_live_<64 hex characters>
Get a valid key at: https://tinyops.cc/settings?tab=api`);
  process.exit(1);
}

const client = new TinyOpsClient(apiUrl, apiKey);

// Startup health check — verify API is reachable and key is valid
try {
  await client.get('/api/mcp/usage');
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`Error: Could not connect to TinyOps API at ${apiUrl}.
${msg}

Troubleshooting:
  - Check TINYOPS_API_URL is correct (default: https://api.tinyops.cc)
  - Verify your API key is valid and not expired/revoked
  - Ensure network access to the API endpoint`);
  process.exit(1);
}

const server = new Server(
  { name: 'tinyops', version: '0.1.0' },
  { capabilities: { tools: {}, resources: {} } },
);

registerTools(server, client);
registerResources(server, client);

const transport = new StdioServerTransport();
await server.connect(transport);
```

#### 3. HTTP Client
**File**: `packages/mcp-server/src/client.ts` (NEW)

```typescript
import type { ApiKeyScope } from '@tinyops/shared';

export interface McpError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  retryAfterSeconds?: number;
}

export class TinyOpsClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      method,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'X-MCP-Client': 'tinyops-mcp-server/0.1.0',
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!res.ok) {
      const error = await res.json().catch(() => ({ code: 'UNKNOWN', message: res.statusText }));
      throw new McpToolError(error.code ?? 'API_ERROR', error.message ?? `HTTP ${res.status}`, res.status, error.details);
    }

    if (res.status === 204) return {} as T;
    return res.json() as T;
  }

  get = <T>(path: string) => this.request<T>('GET', path);
  post = <T>(path: string, body?: unknown) => this.request<T>('POST', path, body);
  patch = <T>(path: string, body?: unknown) => this.request<T>('PATCH', path, body);
  del = <T>(path: string) => this.request<T>('DELETE', path);
}

export class McpToolError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'McpToolError';
  }

  toMcpContent() {
    return {
      isError: true,
      content: [{
        type: 'text' as const,
        text: JSON.stringify({
          error: this.code,
          message: this.message,
          ...(this.details && { details: this.details }),
          help: this.getHelpText(),
        }, null, 2),
      }],
    };
  }

  private getHelpText(): string {
    switch (this.code) {
      case 'PLAN_LIMIT_EXCEEDED': return 'Upgrade your plan or remove existing resources to continue.';
      case 'API_KEY_INVALID': return 'Check that your API key is valid and not expired or revoked.';
      case 'RATE_LIMITED': return `Try again in ${this.details?.retryAfterSeconds ?? 60} seconds.`;
      case 'SCOPE_INSUFFICIENT': return 'This action requires a higher-scoped API key (write or admin).';
      default: return 'Check the TinyOps dashboard for more details.';
    }
  }
}
```

#### 4. Utility Module
**File**: `packages/mcp-server/src/util.ts` (NEW)

```typescript
import type { TinyOpsClient, McpToolError } from './client.js';

export type ToolHandler = (
  args: Record<string, unknown>,
  client: TinyOpsClient,
) => Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }>;

export function formatResult(data: unknown): { content: Array<{ type: 'text'; text: string }> } {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

export function formatError(code: string, message: string, hint?: string): { content: Array<{ type: 'text'; text: string }>; isError: true } {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: code, message, ...(hint && { hint }) }, null, 2) }] };
}
```

#### 5. Tool Handler Implementations
**File structure**: Each tool is a single exported handler function. No individual `setRequestHandler` calls — all dispatching is centralized in `tools/index.ts`.

**File**: `packages/mcp-server/src/tools/handlers.ts` (NEW)

```typescript
import type { TinyOpsClient } from '../client.js';
import type { ToolHandler } from '../util.js';
import { formatResult } from '../util.js';

export const listRules: ToolHandler = async (args, client) => {
  const params = new URLSearchParams();
  if (args.page) params.set('page', String(args.page));
  if (args.mode) params.set('mode', String(args.mode));
  if (args.triggerType) params.set('triggerType', String(args.triggerType));
  const rules = await client.get(`/api/mcp/rules?${params}`);
  return formatResult(rules);
};

export const getRule: ToolHandler = async (args, client) => {
  const rule = await client.get(`/api/mcp/rules/${args.ruleId}`);
  return formatResult(rule);
};

export const listExecutions: ToolHandler = async (args, client) => {
  const params = new URLSearchParams();
  if (args.ruleId) params.set('ruleId', String(args.ruleId));
  if (args.status) params.set('status', String(args.status));
  if (args.page) params.set('page', String(args.page));
  if (args.pageSize) params.set('pageSize', String(args.pageSize));
  return formatResult(await client.get(`/api/mcp/executions?${params}`));
};

export const getExecution: ToolHandler = async (args, client) => {
  return formatResult(await client.get(`/api/mcp/executions/${args.executionId}`));
};

export const getUsage: ToolHandler = async (_args, client) => {
  return formatResult(await client.get('/api/mcp/usage'));
};

export const createRule: ToolHandler = async (args, client) => {
  const result = await client.post('/api/mcp/rules', { yaml: args.yaml });
  return formatResult({
    ...result,
    note: 'Rule created in SHADOW mode. Use promote_rule to move it to live after verifying with test_rule.',
  });
};

export const updateRule: ToolHandler = async (args, client) => {
  const result = await client.post(`/api/mcp/rules/${args.ruleId}/update`, { yaml: args.yaml });
  return formatResult(result);
};

export const promoteRule: ToolHandler = async (args, client) => {
  const result = await client.post(`/api/mcp/rules/${args.ruleId}/promote`);
  return formatResult(result);
};

export const validateRuleYaml: ToolHandler = async (args, client) => {
  return formatResult(await client.post('/api/mcp/rules/validate', { yaml: args.yaml }));
};

export const testRule: ToolHandler = async (args, client) => {
  return formatResult(await client.post(`/api/mcp/rules/${args.ruleId}/test`));
};

export const setRuleMode: ToolHandler = async (args, client) => {
  const result = await client.post(`/api/mcp/rules/${args.ruleId}/mode`, { mode: args.mode });
  return formatResult(result);
};

export const deleteRule: ToolHandler = async (args, client) => {
  if (!args.confirmationToken) {
    const token = await client.post<{ token: string; expiresInSeconds: number; rule: unknown }>('/api/mcp/rules/delete-confirm', { ruleId: args.ruleId });
    return formatResult({
      status: 'confirmation_required',
      confirmationToken: token.token,
      expiresInSeconds: token.expiresInSeconds,
      rule: token.rule,
      message: `Confirm deletion by calling delete_rule again with this confirmationToken. Expires in ${token.expiresInSeconds}s.`,
    });
  }
  const result = await client.post('/api/mcp/rules/delete', { ruleId: args.ruleId, confirmationToken: args.confirmationToken });
  return formatResult(result);
};
```

#### 6. Tool Registry (Centralized Dispatch)
**File**: `packages/mcp-server/src/tools/index.ts` (NEW)

All tool dispatch is centralized here. Individual handlers are imported from `handlers.ts` — they do NOT call `setRequestHandler` themselves (only one handler allowed per request type in the MCP SDK).

```typescript
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { TinyOpsClient } from '../client.js';
import { McpToolError } from '../client.js';
import type { ToolHandler } from '../util.js';
import * as handlers from './handlers.js';

const TOOL_DEFINITIONS = [
  {
    name: 'list_rules',
    description: 'List automation rules in your TinyOps organization (paginated, 20 per page). Returns name, mode (live/shadow/disabled), trigger type, last run status, run count, source, and shadow progress for shadow-mode rules. Response includes pagination: { data, page, pageSize, total, totalPages }. Use page parameter if totalPages > 1.',
    inputSchema: {
      type: 'object',
      properties: {
        page: { type: 'number', description: 'Page number (default: 1). Check totalPages in response.' },
        mode: { type: 'string', enum: ['live', 'shadow', 'disabled'], description: 'Filter by rule mode. Use "shadow" to see rules awaiting promotion.' },
        triggerType: { type: 'string', enum: ['schedule', 'webhook', 'poll'], description: 'Filter by trigger type' },
      },
    },
  },
  {
    name: 'get_rule',
    description: 'Get full details of a single rule including its YAML source, parsed conditions, actions, schedule guards, and execution history summary.',
    inputSchema: {
      type: 'object',
      properties: { ruleId: { type: 'string', description: 'The rule UUID' } },
      required: ['ruleId'],
    },
  },
  {
    name: 'list_executions',
    description: 'Query execution history. Shows when rules fired, whether conditions passed, action results, and any errors. Use to debug why a rule did or did not fire.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleId: { type: 'string', description: 'Filter by rule ID' },
        status: { type: 'string', enum: ['success', 'failure', 'skipped', 'timeout', 'running'], description: 'Filter by status' },
        page: { type: 'number', description: 'Page number (default: 1)' },
        pageSize: { type: 'number', description: 'Results per page (default: 20, max: 50)' },
      },
    },
  },
  {
    name: 'get_execution',
    description: 'Get full details of a single execution including trigger data, condition evaluation result, action output, duration, and any error messages.',
    inputSchema: {
      type: 'object',
      properties: { executionId: { type: 'string', description: 'The execution UUID' } },
      required: ['executionId'],
    },
  },
  {
    name: 'get_usage',
    description: 'Get current usage statistics vs plan limits. Shows rules count, executions today, integrations connected, remaining capacity, and API key rate limit status.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_rule',
    description: 'Create a new automation rule from YAML. Rules created via MCP always start in SHADOW mode (they evaluate but do not fire actions). Use promote_rule to move to live after testing. Minimum YAML structure: name (string), trigger (type: schedule|webhook|poll), condition (provider, check, operator, value), action (provider, method, params). Use validate_rule_yaml first to check syntax. Read tinyops://rule-templates for examples.',
    inputSchema: {
      type: 'object',
      properties: { yaml: { type: 'string', description: 'The rule YAML source. Must include name, trigger, and action sections. Max 10KB.' } },
      required: ['yaml'],
    },
  },
  {
    name: 'update_rule',
    description: 'Update an existing rule with new YAML. Preserves the rule ID, execution history, and shadow run counts. The rule stays in its current mode.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleId: { type: 'string', description: 'The rule UUID to update' },
        yaml: { type: 'string', description: 'The updated rule YAML source' },
      },
      required: ['ruleId', 'yaml'],
    },
  },
  {
    name: 'promote_rule',
    description: 'Promote a rule from shadow mode to live. The rule will start executing real actions on the next trigger. Only works on rules currently in shadow mode.',
    inputSchema: {
      type: 'object',
      properties: { ruleId: { type: 'string', description: 'The rule UUID to promote' } },
      required: ['ruleId'],
    },
  },
  {
    name: 'validate_rule_yaml',
    description: 'Validate rule YAML syntax and structure without creating the rule. Returns validation errors or confirms the YAML is valid. Use before create_rule to catch issues.',
    inputSchema: {
      type: 'object',
      properties: { yaml: { type: 'string', description: 'The rule YAML to validate' } },
      required: ['yaml'],
    },
  },
  {
    name: 'test_rule',
    description: 'Dry-run an existing rule: evaluate its conditions against current data and show what action payload would fire, without actually executing it.',
    inputSchema: {
      type: 'object',
      properties: { ruleId: { type: 'string', description: 'The rule UUID to test' } },
      required: ['ruleId'],
    },
  },
  {
    name: 'set_rule_mode',
    description: 'Change a rule mode to shadow, disabled, or live. Use to pause a live rule (set to disabled), re-enable (set to shadow), or promote (set to live). Commonly used to temporarily disable a rule during maintenance.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleId: { type: 'string', description: 'The rule UUID' },
        mode: { type: 'string', enum: ['live', 'shadow', 'disabled'], description: 'Target mode' },
      },
      required: ['ruleId', 'mode'],
    },
  },
  {
    name: 'delete_rule',
    description: 'Delete an automation rule. Requires two calls: first without confirmationToken (returns token + rule details with expiry time), then with confirmationToken to confirm deletion. Token expires in 5 minutes.',
    inputSchema: {
      type: 'object',
      properties: {
        ruleId: { type: 'string', description: 'The rule UUID to delete' },
        confirmationToken: { type: 'string', description: 'Confirmation token from the first call. Omit on first call to get the token.' },
      },
      required: ['ruleId'],
    },
  },
];

// Map tool names to handler functions
const toolHandlers = new Map<string, ToolHandler>([
  ['list_rules', handlers.listRules],
  ['get_rule', handlers.getRule],
  ['list_executions', handlers.listExecutions],
  ['get_execution', handlers.getExecution],
  ['get_usage', handlers.getUsage],
  ['create_rule', handlers.createRule],
  ['update_rule', handlers.updateRule],
  ['promote_rule', handlers.promoteRule],
  ['set_rule_mode', handlers.setRuleMode],
  ['validate_rule_yaml', handlers.validateRuleYaml],
  ['test_rule', handlers.testRule],
  ['delete_rule', handlers.deleteRule],
]);

export function registerTools(server: Server, client: TinyOpsClient) {
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_DEFINITIONS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const handler = toolHandlers.get(name);
    if (!handler) {
      return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] };
    }
    try {
      return await handler(args ?? {}, client);
    } catch (err) {
      if (err instanceof McpToolError) return err.toMcpContent();
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'INTERNAL_ERROR', message: String(err) }) }] };
    }
  });
}
```

#### 7. MCP Resources
**File**: `packages/mcp-server/src/resources/index.ts` (NEW)

```typescript
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListResourcesRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { TinyOpsClient } from '../client.js';

export function registerResources(server: Server, client: TinyOpsClient) {
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: 'tinyops://providers',
        name: 'Available Providers',
        description: 'All supported providers (GitHub, Slack, Vercel, etc.) with their available checks and actions.',
        mimeType: 'application/json',
      },
      {
        uri: 'tinyops://operators',
        name: 'Condition Operators',
        description: 'All 12 condition operators (gt, lt, eq, gte, lte, contains, not_contains, matches, none_match, any_match, is_empty, is_not_empty) with descriptions and valid value types.',
        mimeType: 'application/json',
      },
      {
        uri: 'tinyops://plan-limits',
        name: 'Plan Limits',
        description: 'Current organization plan limits: max rules, executions/day, integrations, poll interval.',
        mimeType: 'application/json',
      },
      {
        uri: 'tinyops://rule-templates',
        name: 'Rule Templates',
        description: 'Example rule YAML templates for common use cases (stale PR alerts, deploy safety, cost monitoring).',
        mimeType: 'application/json',
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;

    switch (uri) {
      case 'tinyops://providers': {
        const providers = await client.get('/api/mcp/resources/providers');
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(providers, null, 2) }] };
      }
      case 'tinyops://operators': {
        // Static — served from shared constants
        const operators = getOperatorDefinitions();
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(operators, null, 2) }] };
      }
      case 'tinyops://plan-limits': {
        const limits = await client.get('/api/mcp/resources/plan-limits');
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(limits, null, 2) }] };
      }
      case 'tinyops://rule-templates': {
        const templates = getRuleTemplates();
        return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(templates, null, 2) }] };
      }
      default:
        throw new Error(`Unknown resource: ${uri}`);
    }
  });
}

function getOperatorDefinitions() {
  return [
    { operator: 'gt', description: 'Greater than (numeric)', example: 'value: 3' },
    { operator: 'lt', description: 'Less than (numeric)', example: 'value: 10' },
    { operator: 'eq', description: 'Equal to (string or numeric)', example: 'value: "main"' },
    { operator: 'gte', description: 'Greater than or equal (numeric)', example: 'value: 5' },
    { operator: 'lte', description: 'Less than or equal (numeric)', example: 'value: 100' },
    { operator: 'contains', description: 'String contains substring', example: 'value: "hotfix"' },
    { operator: 'not_contains', description: 'String does not contain substring', example: 'value: "WIP"' },
    { operator: 'matches', description: 'Glob pattern match', example: 'value: "feature/*"' },
    { operator: 'none_match', description: 'No items in array match pattern', example: 'value: "*.test.ts"' },
    { operator: 'any_match', description: 'At least one item matches pattern', example: 'value: "src/**"' },
    { operator: 'is_empty', description: 'Value is empty/zero/null', example: '(no value needed)' },
    { operator: 'is_not_empty', description: 'Value is not empty/zero/null', example: '(no value needed)' },
  ];
}

function getRuleTemplates() {
  return [
    {
      name: 'Stale PR Alert',
      description: 'Notify Slack when a PR has been open for 3+ days',
      yaml: `name: Stale PR Alert
trigger:
  type: poll
  interval: 1h
condition:
  provider: github
  check: pr_age_days
  operator: gt
  value: 3
action:
  provider: slack-notifications
  method: send_message
  params:
    channel: "#engineering"
    message: "PR has been open for over 3 days"`,
    },
    {
      name: 'Deploy Safety Check',
      description: 'Block deploys on Friday afternoons',
      yaml: `name: Deploy Safety - No Friday Deploys
trigger:
  type: webhook
  event: deployment
  source: github
condition:
  provider: github
  check: deploy_day
  operator: eq
  value: 5
action:
  provider: github
  method: create_comment
  params:
    body: "Deploy blocked: No deployments on Fridays after 2pm"
schedule_guard:
  during_business_hours: true
  days_of_week: [5]`,
    },
    {
      name: 'Large PR Warning',
      description: 'Comment on PRs with more than 500 lines changed',
      yaml: `name: Large PR Warning
trigger:
  type: webhook
  event: pull_request.opened
  source: github
condition:
  provider: github
  check: pr_lines_changed
  operator: gt
  value: 500
action:
  provider: github
  method: create_comment
  params:
    body: "This PR has over 500 lines changed. Consider splitting into smaller PRs for easier review."`,
    },
    {
      name: 'Missing Description Check',
      description: 'Flag PRs with no description',
      yaml: `name: Missing PR Description
trigger:
  type: webhook
  event: pull_request.opened
  source: github
condition:
  provider: github
  check: pr_description
  operator: is_empty
action:
  provider: slack-notifications
  method: send_message
  params:
    channel: "#code-review"
    message: "A PR was opened without a description"`,
    },
    {
      name: 'Daily Execution Summary',
      description: 'Scheduled daily digest of rule executions',
      yaml: `name: Daily Execution Summary
trigger:
  type: schedule
  cron: "0 9 * * 1-5"
condition:
  provider: github
  check: open_prs
  operator: gt
  value: 0
action:
  provider: email
  method: send
  params:
    subject: "TinyOps Daily Summary"
    template: "daily_digest"
schedule_guard:
  days_of_week: [1, 2, 3, 4, 5]`,
    },
    {
      name: 'Vercel Deploy Failure Alert',
      description: 'Alert Slack when a Vercel deployment fails',
      yaml: `name: Vercel Deploy Failure
trigger:
  type: poll
  interval: 5m
condition:
  provider: vercel
  check: last_deploy_status
  operator: eq
  value: "error"
action:
  provider: slack-notifications
  method: send_message
  params:
    channel: "#deploys"
    message: "Vercel deployment failed! Check the dashboard."`,
    },
  ];
}
```

#### 8. MCP API Endpoints (Backend)
**File**: `apps/api/src/modules/mcp/mcp.controller.ts` (NEW)

New controller using `@Public()` to bypass global JwtGuard, with `ApiKeyGuard` at controller level:

```typescript
import { Controller, Get, Post, Body, Param, Query, UseGuards, Req, HttpStatus } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { ApiKeyGuard, type ApiKeyAuthenticatedRequest } from '../auth/guards/api-key.guard';
import { Audit } from '../../common/interceptors/audit.interceptor';
import { AppException } from '../../common/app-exception';
import { McpService } from './mcp.service';
import { validate } from '../../common/validate';
import { z } from 'zod';

// Input validation schemas for MCP endpoints
const uuidParam = z.string().uuid();
const yamlBody = z.object({ yaml: z.string().min(1).max(10240) }); // Max 10KB YAML
const deleteConfirmBody = z.object({ ruleId: z.string().uuid() });
const deleteExecuteBody = z.object({ ruleId: z.string().uuid(), confirmationToken: z.string().min(1).max(64) });

@Controller('api/mcp')
@Public() // Bypasses global JwtGuard — API key auth handled by ApiKeyGuard below
@UseGuards(ApiKeyGuard)
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  // --- Rules ---
  @Get('rules')
  async listRules(@Req() req: ApiKeyAuthenticatedRequest, @Query() query: { page?: string; mode?: string; triggerType?: string }) {
    return this.mcpService.listRules(req.apiKey.orgId, query);
  }

  @Get('rules/:id')
  async getRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    return this.mcpService.getRule(req.apiKey.orgId, id);
  }

  @Post('rules')
  @Audit({
    action: 'mcp.rule.created',
    resourceType: 'rule',
    getMetadata: (body, result) => ({ source: 'mcp', yaml: (body as { yaml?: string }).yaml?.slice(0, 200) }),
  })
  async createRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: { yaml: string }) {
    this.requireScope(req, 'write');
    return this.mcpService.createRule(req.apiKey.orgId, req.apiKey.id, body.yaml);
  }

  @Post('rules/:id/update')
  @Audit({ action: 'mcp.rule.updated', resourceType: 'rule' })
  async updateRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string, @Body() body: { yaml: string }) {
    this.requireScope(req, 'write');
    return this.mcpService.updateRule(req.apiKey.orgId, id, body.yaml);
  }

  @Post('rules/:id/promote')
  @Audit({ action: 'mcp.rule.promoted', resourceType: 'rule' })
  async promoteRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    this.requireScope(req, 'write');
    return this.mcpService.promoteRule(req.apiKey.orgId, id);
  }

  @Post('rules/:id/mode')
  @Audit({ action: 'mcp.rule.mode_changed', resourceType: 'rule' })
  async setRuleMode(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string, @Body() body: { mode: string }) {
    this.requireScope(req, 'write');
    return this.mcpService.setRuleMode(req.apiKey.orgId, id, body.mode);
  }

  @Post('rules/validate')
  async validateRule(@Body() body: { yaml: string }) {
    return this.mcpService.validateRule(body.yaml);
  }

  @Post('rules/:id/test')
  async testRule(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    return this.mcpService.testRule(req.apiKey.orgId, id);
  }

  @Post('rules/delete-confirm')
  async deleteConfirm(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: { ruleId: string }) {
    this.requireScope(req, 'write');
    return this.mcpService.generateDeleteToken(req.apiKey.orgId, body.ruleId);
  }

  @Post('rules/delete')
  @Audit({ action: 'mcp.rule.deleted', resourceType: 'rule' })
  async deleteRule(@Req() req: ApiKeyAuthenticatedRequest, @Body() body: { ruleId: string; confirmationToken: string }) {
    this.requireScope(req, 'write');
    return this.mcpService.executeDelete(req.apiKey.orgId, body.ruleId, body.confirmationToken);
  }

  // --- Executions ---
  @Get('executions')
  async listExecutions(@Req() req: ApiKeyAuthenticatedRequest, @Query() query: { ruleId?: string; status?: string; page?: string; pageSize?: string }) {
    return this.mcpService.listExecutions(req.apiKey.orgId, query);
  }

  @Get('executions/:id')
  async getExecution(@Req() req: ApiKeyAuthenticatedRequest, @Param('id') id: string) {
    return this.mcpService.getExecution(req.apiKey.orgId, id);
  }

  // --- Usage ---
  @Get('usage')
  async getUsage(@Req() req: ApiKeyAuthenticatedRequest) {
    return this.mcpService.getUsage(req.apiKey.orgId, req.apiKey.id);
  }

  // --- Resources ---
  @Get('resources/providers')
  async getProviders(@Req() req: ApiKeyAuthenticatedRequest) {
    return this.mcpService.getProviders(req.apiKey.orgId);
  }

  @Get('resources/plan-limits')
  async getPlanLimits(@Req() req: ApiKeyAuthenticatedRequest) {
    return this.mcpService.getPlanLimits(req.apiKey.orgId);
  }

  // Synchronous scope check — no dynamic import needed
  private requireScope(req: ApiKeyAuthenticatedRequest, minimum: 'write' | 'admin'): void {
    const scopeLevel: Record<string, number> = { read: 0, write: 1, admin: 2 };
    if ((scopeLevel[req.apiKey.scope] ?? 0) < scopeLevel[minimum]) {
      throw new AppException({
        code: 'SCOPE_INSUFFICIENT',
        message: `This action requires "${minimum}" scope. Your API key has "${req.apiKey.scope}" scope.`,
        status: HttpStatus.FORBIDDEN,
        recoverable: false,
      });
    }
  }
}
```

**Audit Attribution Strategy**: The `@Audit` decorator captures `request.user.userId` which is set to the API key's UUID by `ApiKeyGuard`. Since this UUID does NOT exist in the `users` table, the `actorId` FK constraint would reject it.

**File**: `apps/api/src/common/interceptors/audit.interceptor.ts` (MODIFY)

**HARD PREREQUISITE**: This modification MUST be applied before any `@Audit()`-decorated MCP endpoint is called. If the ApiKeyGuard sets `request.user.userId` to the API key UUID and this modification is missing, every audited MCP action will throw a FK violation (`audit_events.actor_id REFERENCES users(id)`).

Add MCP-awareness to the `intercept()` method. After extracting `user` from request, check for API key context:

```typescript
// In the intercept() method, after: const user = request.user;
const apiKeyCtx = (request as any).apiKey as { id: string; orgId: string; scope: string } | undefined;
const actorId = apiKeyCtx ? null : user?.userId ?? null;
const enrichedMetadata = apiKeyCtx
  ? { ...metadata, apiKeyId: apiKeyCtx.id, apiKeyScope: apiKeyCtx.scope, source: 'mcp' }
  : metadata;

// Then pass actorId and enrichedMetadata to AuditWriterService.write()
```

This preserves the FK constraint while providing full attribution. The audit trail shows `actorId: null` + `metadata.apiKeyId` for MCP-originated actions, allowing dashboard queries to identify MCP activity.

#### 9. MCP Service (Business Logic)
**File**: `apps/api/src/modules/mcp/mcp.service.ts` (NEW)

```typescript
import { Injectable, Inject, HttpStatus } from '@nestjs/common';
import type IORedis from 'ioredis';
import { RulesService } from '../rules/rules.service';
import { RuleParserService } from '../rules/rule-parser.service';
import { ExecutionsService } from '../executions/executions.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { OrgPlanService } from '../../common/services/org-plan.service';
import { AppException } from '../../common/app-exception';
import { BoundedMap } from '../../common/bounded-map';
import { getDb, rules } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { PLAN_LIMITS, RULE_MODES, type PlanType, type RuleMode } from '@tinyops/shared';
import { randomBytes } from 'crypto';
import { logger } from '../../common/logger';

@Injectable()
export class McpService {
  constructor(
    private readonly rulesService: RulesService,
    private readonly ruleParser: RuleParserService,
    private readonly executionsService: ExecutionsService,
    private readonly integrationsService: IntegrationsService,
    private readonly orgPlanService: OrgPlanService,
    @Inject('REDIS') private readonly redis: IORedis | null,
  ) {}

  // --- Rules: Read ---

  async listRules(orgId: string, query: { page?: string; mode?: string; triggerType?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const result = await this.rulesService.findByOrg(orgId, page, 20, {
      mode: query.mode,
      triggerType: query.triggerType,
    });
    // Enrich with shadow progress for shadow-mode rules
    return {
      ...result,
      data: result.data.map((rule) => ({
        ...rule,
        ...(rule.mode === RULE_MODES.SHADOW && {
          shadowProgress: { successCount: rule.shadowSuccessCount, evaluationCount: rule.shadowEvaluationCount },
        }),
      })),
    };
  }

**Required extension** to `apps/api/src/modules/rules/rules.service.ts` — add filters to `findByOrg`:

```typescript
// Modify the existing findByOrg signature (line 259):
async findByOrg(orgId: string, page = 1, pageSize = 20, filters?: { mode?: string; triggerType?: string }) {
  const conditions = [eq(rules.orgId, orgId)];
  if (filters?.mode) conditions.push(eq(rules.mode, filters.mode));
  if (filters?.triggerType) conditions.push(eq(rules.triggerType, filters.triggerType));

  // Replace the existing .where(eq(rules.orgId, orgId)) with:
  // .where(and(...conditions))
  // ... rest of existing pagination logic unchanged
}
```

  async getRule(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    return rule;
  }

  // --- Rules: Write ---

  async createRule(orgId: string, apiKeyId: string, yaml: string) {
    const plan = await this.getOrgPlan(orgId);
    // Explicitly force shadow mode for ALL MCP-created rules regardless of key scope.
    // We pass callerRole='member' which triggers shadow enforcement in RulesService.create() (line 149).
    // This is intentional even for admin-scoped keys — MCP safety-first philosophy.
    const rule = await this.rulesService.create(orgId, yaml, plan, undefined, 'member');

    // Tag rule with MCP source (uses new `source` varchar column added in migration)
    // Note: `rules` table is imported statically at the top of this file from @tinyops/db
    if (rule?.id) {
      const db = getDb();
      await db.update(rules)
        .set({ source: 'mcp' })
        .where(eq(rules.id, rule.id))
        .catch((err: unknown) => logger.error({ err, ruleId: rule.id }, 'Failed to tag MCP source'));
    }

    return rule;
  }

  async updateRule(orgId: string, ruleId: string, yaml: string) {
    const plan = await this.getOrgPlan(orgId);
    return this.rulesService.update(ruleId, orgId, yaml, plan);
  }

  async promoteRule(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    if (rule.mode === RULE_MODES.LIVE) {
      return { ruleId, mode: 'live', message: 'Rule is already live.' };
    }
    if (rule.mode === RULE_MODES.DISABLED) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Cannot promote a disabled rule. Enable it first (set to shadow mode).', status: HttpStatus.BAD_REQUEST, recoverable: true });
    }

    // Promote shadow → live
    const result = await this.rulesService.setMode(ruleId, orgId, RULE_MODES.LIVE as RuleMode);
    return { ...result, message: 'Rule promoted to live. It will now execute actions when triggered.' };
  }

  async setRuleMode(orgId: string, ruleId: string, mode: string) {
    const validModes = ['live', 'shadow', 'disabled'];
    if (!validModes.includes(mode)) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: `Invalid mode "${mode}". Must be one of: ${validModes.join(', ')}`, status: HttpStatus.BAD_REQUEST, recoverable: true });
    }
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    const result = await this.rulesService.setMode(ruleId, orgId, mode as RuleMode);
    return { ...result, message: `Rule mode changed to ${mode}.` };
  }

  async validateRule(yaml: string) {
    try {
      // RuleParserService is exported from RulesModule — verified in rules.module.ts:26
      const parsed = this.ruleParser.parseOne(yaml);
      return { valid: true, parsed, hint: 'Use create_rule to save this rule (will start in shadow mode).' };
    } catch (err) {
      const errors = err instanceof Error && 'errors' in err
        ? (err as { errors: unknown[] }).errors
        : [err instanceof Error ? err.message : String(err)];
      return {
        valid: false,
        errors,
        yamlHint: 'Ensure your YAML has top-level keys: name, trigger (type + interval/event), condition (provider + check + operator + value), action (provider + method + params).',
        hint: 'Read tinyops://rule-templates and tinyops://operators resources for valid YAML structure.',
      };
    }
  }

  async testRule(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const conditionConfig = rule.conditionConfig as { provider?: string; check?: string; operator?: string; value?: unknown; repo?: string } | null;
    const actionConfig = rule.actionConfig as { provider?: string; method?: string; params?: Record<string, unknown>; repo?: string } | null;

    if (!conditionConfig?.provider || !conditionConfig?.check) {
      return {
        ruleId,
        result: 'no_condition',
        message: 'Rule has no condition — it fires on every trigger.',
        actionPayload: actionConfig,
        note: 'Dry run — no action was executed.',
      };
    }

    try {
      const currentValue = await this.integrationsService.fetchData(
        orgId,
        conditionConfig.provider,
        conditionConfig.check,
        { repo: conditionConfig.repo },
      );
      const wouldFire = this.evaluateCondition(currentValue, conditionConfig.operator!, conditionConfig.value);
      return {
        ruleId,
        condition: conditionConfig,
        currentValue,
        wouldFire,
        actionPayload: wouldFire ? actionConfig : null,
        note: 'Dry run — no action was executed.',
      };
    } catch (err) {
      return { ruleId, result: 'error', error: String(err), message: 'Could not fetch condition data. Integration may be disconnected.' };
    }
  }

  // --- Rules: Delete (two-step with Redis-stored token) ---

  async generateDeleteToken(orgId: string, ruleId: string) {
    const rule = await this.rulesService.findByIdAndOrg(ruleId, orgId);
    if (!rule) throw new AppException({ code: 'NOT_FOUND', message: 'Rule not found', status: HttpStatus.NOT_FOUND, recoverable: false });

    const token = randomBytes(16).toString('hex');
    const tokenData = JSON.stringify({ ruleId, orgId });
    const ttlSeconds = 300; // 5 minutes

    // Store in Redis for multi-instance compatibility; fall back to in-memory for single-instance
    if (this.redis) {
      await this.redis.set(`mcp_del:${token}`, tokenData, 'EX', ttlSeconds);
    } else {
      this.deleteTokenFallback.set(token, tokenData);
    }

    return {
      token,
      expiresInSeconds: ttlSeconds,
      rule: { id: rule.id, name: rule.name, mode: rule.mode, lastRunAt: rule.lastRunAt },
    };
  }

  async executeDelete(orgId: string, ruleId: string, confirmationToken: string) {
    let raw: string | null = null;

    if (this.redis) {
      const redisKey = `mcp_del:${confirmationToken}`;
      raw = await this.redis.get(redisKey);
      if (raw) await this.redis.del(redisKey);
    } else {
      raw = this.deleteTokenFallback.get(confirmationToken) ?? null;
      if (raw) this.deleteTokenFallback.delete(confirmationToken);
    }

    if (!raw) {
      throw new AppException({
        code: 'VALIDATION_FAILED',
        message: 'Invalid or expired confirmation token (5 min TTL). Call delete_rule again with only ruleId (no confirmationToken) to get a new token.',
        status: HttpStatus.BAD_REQUEST,
        recoverable: true,
        details: { action: 'retry_without_token', ruleId },
      });
    }

    const tokenData = JSON.parse(raw) as { ruleId: string; orgId: string };
    if (tokenData.ruleId !== ruleId || tokenData.orgId !== orgId) {
      throw new AppException({ code: 'VALIDATION_FAILED', message: 'Confirmation token does not match this rule.', status: HttpStatus.BAD_REQUEST, recoverable: true });
    }

    return this.rulesService.delete(ruleId, orgId);
  }

  // In-memory fallback for delete tokens when Redis unavailable (single-instance only)
  private deleteTokenFallback = new BoundedMap<string, string>({
    maxSize: 100,
    ttlMs: 300_000, // 5 minutes
    mode: 'count',
    name: 'mcp-delete-tokens',
  });

  // --- Executions ---

  async listExecutions(orgId: string, query: { ruleId?: string; status?: string; page?: string; pageSize?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
    return this.executionsService.findByOrgId(orgId, { ruleId: query.ruleId, status: query.status, page, pageSize });
  }

  async getExecution(orgId: string, executionId: string) {
    const execution = await this.executionsService.findById(executionId);
    if (!execution || execution.orgId !== orgId) {
      throw new AppException({ code: 'NOT_FOUND', message: 'Execution not found', status: HttpStatus.NOT_FOUND, recoverable: false });
    }
    return execution;
  }

  // --- Usage ---

  async getUsage(orgId: string, apiKeyId?: string) {
    const plan = await this.getOrgPlan(orgId);
    const limits = PLAN_LIMITS[plan];
    const executionsToday = await this.executionsService.countToday(orgId);
    const ruleCount = await this.rulesService.countByOrg(orgId);

    // Include API key rate limit status if available
    let apiKeyRateStatus: { rateLimitPerMinute: number; note: string } | undefined;
    if (apiKeyId) {
      apiKeyRateStatus = {
        rateLimitPerMinute: limits.maxApiCallsPerMinute,
        note: 'Per-minute rate limit for this API key.',
      };
    }

    return {
      plan,
      rules: { current: ruleCount, limit: limits.maxRules },
      executionsToday: { current: executionsToday, limit: limits.maxExecutionsPerDay },
      integrations: { limit: limits.integrations },
      apiKey: apiKeyRateStatus,
    };
  }

  // --- Resources ---

  async getProviders(orgId: string) {
    const integrations = await this.integrationsService.listByOrg(orgId);
    const providers = ['github', 'vercel', 'slack-notifications', 'email'];
    const result = [];

    for (const provider of providers) {
      const checks = this.integrationsService.getChecks(provider);
      const actions = this.integrationsService.getActions(provider);
      const connected = integrations.some((i: { provider: string }) => i.provider === provider);
      result.push({ provider, connected, checks, actions });
    }

    return result;
  }

  async getPlanLimits(orgId: string) {
    const plan = await this.getOrgPlan(orgId);
    return { plan, limits: PLAN_LIMITS[plan] };
  }

  // --- Helpers ---

  // Delegates to shared OrgPlanService (avoids duplicating this query in 3+ places)
  private async getOrgPlan(orgId: string): Promise<PlanType> {
    return this.orgPlanService.getPlan(orgId);
  }

  private evaluateCondition(currentValue: unknown, operator: string, threshold: unknown): boolean {
    const num = Number(currentValue);
    const threshNum = Number(threshold);
    switch (operator) {
      case 'gt': return num > threshNum;
      case 'lt': return num < threshNum;
      case 'eq': return currentValue === threshold || num === threshNum;
      case 'gte': return num >= threshNum;
      case 'lte': return num <= threshNum;
      case 'contains': return String(currentValue).includes(String(threshold));
      case 'not_contains': return !String(currentValue).includes(String(threshold));
      case 'is_empty': return currentValue === null || currentValue === '' || currentValue === 0;
      case 'is_not_empty': return currentValue !== null && currentValue !== '' && currentValue !== 0;
      default: return false;
    }
  }
}
```

#### 10. MCP Module
**File**: `apps/api/src/modules/mcp/mcp.module.ts` (NEW)

```typescript
import { Module } from '@nestjs/common';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';
import { RulesModule } from '../rules/rules.module';
import { ExecutionsModule } from '../executions/executions.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ApiKeysModule } from '../api-keys/api-keys.module';

@Module({
  imports: [RulesModule, ExecutionsModule, IntegrationsModule, ApiKeysModule], // RedisModule is @Global(), available everywhere
  controllers: [McpController],
  providers: [McpService], // OrgPlanService imported via ApiKeysModule exports
})
export class McpModule {}
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `McpService.createRule()`: always produces shadow-mode rule
- `McpService.validateRule()`: returns `{ valid: true }` for good YAML, `{ valid: false, errors: [...] }` for bad
- `McpService.generateDeleteToken()`: returns token, stores with 5min TTL
- `McpService.executeDelete()`: works with valid token, rejects expired/invalid/mismatched
- `McpService.testRule()`: returns condition evaluation without firing action
- `McpService.getUsage()`: returns correct counts vs limits
- MCP tool handlers: correct request → response mapping, error → McpToolError conversion

#### Integration Tests:
- Full MCP server lifecycle: connect → list_tools → call tool → get response
- API key auth flow through MCP endpoints: valid key succeeds, invalid rejected
- Scope enforcement: read key cannot call create_rule, write key can
- Rate limiting: exhaust API key limit → tool call returns rate limit error

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/mcp-server build` compiles
- [ ] `pnpm --filter @tinyops/mcp-server test` passes
- [ ] `pnpm --filter @tinyops/api test` passes with new MCP module tests
- [x] TypeScript type-check passes
- [ ] ESLint passes

#### Manual Verification:
- [ ] MCP server starts via `TINYOPS_API_KEY=xxx node packages/mcp-server/dist/index.js`
- [ ] Claude Code can connect and call tools
- [ ] `list_rules` returns org rules
- [ ] `create_rule` creates in shadow mode
- [ ] `delete_rule` requires two calls (confirm → execute)
- [ ] Invalid API key produces clear error message
- [ ] Rate-limited key gets helpful error with retry time

---

## Phase 3: Dashboard UI — API Key Management & MCP Connection

### Overview
Replace the "Coming Soon" placeholder with functional API key CRUD and add MCP connection setup guide.

### Implementation:

#### 0. UI Primitives (Prerequisites)

**File**: `apps/web/src/components/ui/dialog.tsx` (MODIFY)

Extend the existing Dialog component with an `onInterceptClose` prop. When provided and returning `true`, Escape and backdrop clicks call `onInterceptClose()` instead of `onClose()`. This allows the key reveal step to show a sub-confirmation before closing:

```typescript
interface DialogProps {
  open: boolean;
  onClose: () => void;
  onInterceptClose?: () => boolean; // Return true to prevent close
  // ... existing props
}
```

In the Escape handler and backdrop click: `if (onInterceptClose?.()) return;` before calling `onClose()`.

**File**: `apps/web/src/components/ui/dropdown-menu.tsx` (NEW)

Minimal wrapper around `@radix-ui/react-dropdown-menu`. Provides `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuSeparator`. Handles:
- Keyboard navigation (arrow keys, Enter/Space to select) — Radix built-in
- Focus management on open/close
- Styling consistent with existing Popover patterns (glass bg, border, shadow)

Install: `pnpm --filter web add @radix-ui/react-dropdown-menu`

#### 1. API Key Manager (Full Rewrite)
**File**: `apps/web/src/components/settings/api-key-manager.tsx` (REWRITE)

Replace the entire placeholder component with functional implementation:

- **Key list table**: Name, prefix (masked), scope badge (Read=muted/gray, Write=blue/accent matching "Recommended" badge, Admin=amber/warning — consistent with create modal scope card variants), expires, last used (relative time with absolute timestamp in title tooltip), overflow menu (rotate, revoke)
- **Create button**: Opens modal
- **Empty state**: "No API keys yet. Create one to connect AI agents via MCP."
- **Rate limit indicator**: Subtle progress bar below key list header showing plan-level rate limit ("120 calls/min on Pro plan") — static display from plan limits, not real-time usage. Per-key `lastUsedAt` timestamps already show activity recency. Real-time rate consumption monitoring deferred to post-launch (requires new JWT-authenticated endpoint).
- **Revoked keys**: Hidden by default; "Show revoked (N)" toggle below active table. Muted opacity (not strikethrough — hard to read on monospace)
- **Loading state**: 3 shimmer skeleton rows matching table layout, with `aria-live="polite"` container
- **Error state**: Uses existing error pattern with retry button

Component structure:
```
ApiKeyManager
├── ApiKeyTable (active keys with skeleton/error states)
│   └── ApiKeyRow (with overflow: rotate, revoke, copy ID)
├── ApiKeyCreateModal (single form + reveal step)
├── ApiKeyRevokeDialog (shows lastUsedAt, warns if active, suggests rotation alternative)
├── ApiKeyRotateDialog (shows new key in one-time reveal)
└── RevokedKeysSection (collapsed, muted, with 30-day visibility note)
```

**Keyboard accessibility**:
- Only the overflow menu trigger button on each row is tabbable (standard Vercel/Linear pattern — avoids bloating tab order with one stop per row)
- Overflow menu items support arrow-key navigation (Radix DropdownMenu handles this natively)
- Create modal: Enter submits form, Tab cycles through fields naturally
- Reveal step: `Ctrl+C` / `Cmd+C` copies key when code block is focused (browser native)
- Escape in reveal step triggers the sub-confirmation dialog via `onInterceptClose` (not instant close)

#### 2. Create API Key Modal
**File**: `apps/web/src/components/settings/api-key-create-modal.tsx` (NEW)

Two-step modal (single form + reveal):

**Step 1: Configuration form** (all fields visible together — not a multi-step wizard):
- **Name**: text input (required)
- **Description**: text input (optional)
- **Scope**: Card-style radio buttons (full-width clickable cards) with:
  - Read (variant="default"): "List rules, view executions, check integration status"
  - Write (variant="accent", with "Recommended for MCP" badge): "Create rules (always shadow mode), update rules, test rules, validate YAML. Cannot delete or manage team."
  - Admin (variant="warning"): "Full org control including team and billing. Only needed if managing API keys programmatically. Not recommended for MCP."
- **Expiration**: select: 30 days / 60 days / 90 days / Never (with inline note: "Keys without expiration are less secure. Consider 90 days.")

**Step 2: One-time key reveal** (separate view after creation):
- Large monospace key display in a highlighted code block
- **Primary action**: "Copy to clipboard" (large, prominent)
- **Secondary actions**: "Download as .env.local.tinyops" (file content: `# TinyOps API Key - [key name]\n# Created: [date]\n# Scope: [scope]\n# DELETE THIS FILE after copying the key to your MCP config\nTINYOPS_API_KEY=to_live_...`). Inline note below button: "Delete this file after pasting the key into your MCP settings."
- **Warning text**: "This key will not be shown again. Store it securely."
- **Modal behavior hardening**:
  - Escape key intercepted: shows sub-confirmation "Are you sure? You will never see this key again."
  - Backdrop click disabled during reveal step
  - "Done" button disabled for 3 seconds with countdown text: "Copy your key first (3s)" → "Copy your key first (2s)" → "Copy your key first (1s)" → enabled "Done"
  - Track whether Copy/Download was clicked; if neither, show additional warning on "Done" click
- **"Create another" shortcut**: Resets form with scope always defaulting to "write" (recommended), pre-fills name/description patterns from previous key (useful for creating key pairs)

#### 3. MCP Connection Section
**File**: `apps/web/src/components/settings/mcp-connection.tsx` (NEW)

Section directly below API keys in the API tab:

```
--- Connect AI Agents ---
"MCP (Model Context Protocol) lets your AI coding assistant directly query and
manage your TinyOps rules without leaving the terminal."
[Set up connection →]

Status: No API keys active (or: Last API activity 2 min ago via "MCP Server" key)
```

Note: Status is based on `lastUsedAt` from active API keys — no client identification (all clients use same binary). Shows key name, not client app name.

Clicking "Set up" expands the inline setup guide (not a new page/modal). Uses "AI Agent Access" as primary label with "(MCP)" as subtitle — most users won't know what MCP means.

#### 4. MCP Setup Guide
**File**: `apps/web/src/components/settings/mcp-setup-guide.tsx` (NEW)

Inline expandable section with prerequisite validation:

**Prerequisite check**: If no API keys exist, show: "Step 1: Create an API key" with inline CTA that opens create modal (pre-configured: name "MCP Server", scope "write"). Only show setup instructions after at least one key exists.

**Tabs** (with subtitles): Claude Code — "Terminal AI assistant" | Cursor — "AI code editor" | VS Code — "With Continue/Cline" | Claude Desktop — "Chat app" | Other — "Generic stdio config"

**Per-tab config**: Copy-pasteable JSON/command with:
- API key selector dropdown (if multiple keys exist, show by prefix: `to_live_a1b2...`)
- Note: "Use the key you saved when creating [Key Name]" (actual key not shown, one-time reveal already passed)

**Example Claude Code tab:**
```
Option 1 (recommended — persistent):
Add to .claude/settings.json:
  {
    "mcpServers": {
      "tinyops": {
        "command": "npx",
        "args": ["@tinyops/mcp-server"],
        "env": { "TINYOPS_API_KEY": "to_live_..." }
      }
    }
  }

Option 2 (quick — session only):
  export TINYOPS_API_KEY="to_live_..."
  claude mcp add tinyops -- npx @tinyops/mcp-server

Note: The export command is temporary (current shell only).
Use Option 1 for permanent setup.
```

**Using pnpm/bun?** (expandable):
- `pnpm dlx @tinyops/mcp-server`
- `bunx @tinyops/mcp-server`

**Available tools list**: Collapsible showing all 12 tools with one-line descriptions

**Common Issues** (collapsible troubleshooting section):
1. "Tools return API_KEY_INVALID" → Key expired/revoked, regenerate from Settings
2. "Rate limited" → Reduce request frequency or upgrade plan
3. "SCOPE_INSUFFICIENT" → Need write-scoped key for create/update/delete
4. "Server won't start" → Check TINYOPS_API_KEY is set, check network access to api.tinyops.cc
5. "Connection drops" → Restart MCP server process, check API key not revoked

#### 5. MCP Attribution in Rules List
**File**: `apps/web/src/components/rules/rule-card.tsx` (MODIFY)

When a rule has `source === 'mcp'` (new varchar column added in Phase 1 migration), display a small "MCP" badge (pill, muted accent color) next to the rule name in the rules list. Tooltip: "Created via API/MCP integration". This lets users distinguish agent-created rules from manually-created ones at a glance.

#### 7. API Tab Integration
**File**: `apps/web/src/components/settings/api-tab.tsx` (MODIFY)

Update to include new components in order (API keys first — primary reason users visit this tab):
1. **API Keys** (new functional component — most important, top of page)
2. **MCP Connection** (new section — directly related to API keys)
3. Webhook Base URL (existing)
4. Webhooks (existing)
5. API Snippets (existing, add MCP examples)

#### 8. API Hooks
**File**: `apps/web/src/hooks/use-api-keys.ts` (NEW)

```typescript
// SWR hooks for API key CRUD
// useApiKeys() — list
// useCreateApiKey() — create + one-time key state
// useRevokeApiKey() — revoke with optimistic update
// useRotateApiKey() — rotate with one-time new key state
```

### Tests (write alongside implementation — TDD):

#### Unit Tests:
- `ApiKeyCreateModal`: validates inputs, generates correct API call
- `ApiKeyManager`: renders keys, handles empty state, overflow menu actions
- `MCP setup guide`: renders correct config per tab, copy button works

#### Integration Tests:
- Create key → appears in list → revoke → disappears from active list
- One-time reveal: key shown after create, not shown on page refresh
- Scope selector: correct permissions displayed per selection

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter web build` compiles
- [ ] `pnpm --filter web lint` passes
- [x] TypeScript type-check passes

#### Manual Verification:
- [ ] API key table loads and displays keys correctly
- [ ] Create modal walks through all steps
- [ ] One-time key reveal works (shown once, copy works, not shown after close)
- [ ] Revoke confirmation dialog shows warning
- [ ] Rotate shows new key in one-time reveal
- [ ] MCP setup guide shows correct per-client configs
- [ ] API key selector populates config snippets
- [ ] Empty state renders correctly for new orgs
- [ ] "Coming soon" notification subscribers get transition handled gracefully

---

## Testing Strategy

Tests are integrated into each phase above (TDD approach). Summary of coverage:

| Area | Type | Phase |
|------|------|-------|
| API key generation/hashing | Unit | Phase 1 |
| API key validation (format, expiry, revocation) | Unit | Phase 1 |
| ApiKeyGuard authentication | Unit + Integration | Phase 1 |
| Rate limiting (Redis + fallback) | Unit + Integration | Phase 1 |
| MCP tool handlers (request→response) | Unit | Phase 2 |
| MCP server lifecycle (connect/call/error) | Integration | Phase 2 |
| Scope enforcement | Integration | Phase 2 |
| Shadow-mode enforcement | Unit | Phase 2 |
| Delete confirmation flow | Unit + Integration | Phase 2 |
| Dashboard components | Unit (React Testing Library) | Phase 3 |
| E2E: Create key → Use in MCP → See in audit log | Manual | All |

## Performance Considerations

- **API key validation**: SHA-256 hash lookup, single DB query with index on `key_hash` — O(1)
- **Rate limiting**: Redis INCR is atomic O(1), fallback BoundedMap is O(1)
- **lastUsedAt update**: Fire-and-forget, non-blocking — doesn't slow down tool responses
- **MCP resources**: Provider/operator data is static, served from memory. Plan limits require one DB query (cacheable)
- **Delete tokens**: Redis `SET ... EX 300` primary (multi-instance safe), BoundedMap fallback for single-instance — no DB overhead

## Quality Rules Compliance (REQUIRED)

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes | `ApiKeysService.listByOrg` uses single query, no loops. Provider listing iterates but doesn't do sequential DB writes |
| QR-002: All queries must have limits | Yes | All list queries use `.limit(50)` or pagination with enforced max pageSize |
| QR-003: No raw parseInt | Yes | All numeric parsing uses `Math.max(1, Number(x) || default)` pattern, never raw parseInt |
| QR-004: JSONB typed access | Yes | No new JSONB columns. Existing `conditionConfig` access uses typed cast pattern already in codebase |
| QR-005: Rate limiting fails closed | Yes | `ApiKeyRateLimiter` falls back to in-memory BoundedMap on Redis error — never proceeds unlimited |
| QR-006: Dedup with TTL | N/A | No dedup mechanism introduced |
| QR-007: Token format validation | Yes | API key validated with regex `/^to_live_[a-f0-9]{64}$/` before DB lookup |
| QR-008: Public endpoints rate limited | Yes | No new public endpoints — all MCP endpoints require API key auth |
| QR-009: Fire-and-forget error logging | Yes | `lastUsedAt` update has `.catch(err => logger.error(...))` |
| QR-010: Loops with timeouts | N/A | No polling loops introduced |
| QR-011: DB commit before fallible side-effect | N/A | Rule creation → scheduler registration pattern already handled by existing RulesService |
| QR-012: No hardcoded strings | Yes | Uses `RULE_MODES` constants, `PLAN_LIMITS` from shared package |
| QR-013: Centralized config | Yes | API URL from `appConfig`, no `process.env` in service code (MCP server uses env only in entry point) |
| QR-014: Distinct states | Yes | API key states are distinct: active (no revokedAt, not expired), revoked, expired |
| QR-015: Bulk-load before loop | Yes | Provider listing fetches integrations once, then iterates in-memory |

## ESLint Rules Compliance (REQUIRED)

| ESLint Rule | Maps To | Compliance |
|-------------|---------|------------|
| `tinyops/no-parseint-without-validation` | QR-003 | No parseInt used — all numeric parsing via `Number()` with fallbacks |
| `tinyops/no-unbounded-query` | QR-002 | All queries have `.limit()` — 50 for key list, 20/50 for pagination |
| `tinyops/no-await-in-loop` | QR-001 | No await-in-loop in new services. Provider iteration is sync (getChecks/getActions return cached) |
| `tinyops/no-new-map-without-bounded` | QR-005 | `fallbackMap` and `deleteTokenFallback` both use `BoundedMap`; primary delete tokens use Redis with TTL |
| `no-restricted-syntax` (process.env) | QR-013 | Only in MCP server entry point (config boundary), not in service code |
| `no-restricted-syntax` (empty catch) | QR-009 | All catch blocks log at error level |

## Changelog

**Include entry:** Yes
**Reason:** Major new user-facing feature — API key management and MCP server enabling AI agent integration
**Category:** feature
**Draft title:** "API Keys & MCP Server"
**Draft summary:** "Generate scoped API keys and connect AI agents (Claude Code, Cursor, VS Code) to manage rules, monitor executions, and query integrations via the Model Context Protocol."

## Migration Notes

- New `api_keys` table requires migration via `drizzle-kit generate` then `db:migrate`
- No existing data affected — purely additive schema change
- `PLAN_LIMITS` type extension (adding `maxApiKeys`, `maxApiCallsPerMinute`) is backwards-compatible

### Notify-Interest Email (Post-Deploy Task)

After the feature is deployed and live:
1. Query `notify_interest` table for `feature = 'api-keys'`
2. Send one-time announcement email to each subscriber:
   - Subject: "API Keys & MCP are live — connect your AI agent"
   - Body: Brief announcement + "Create your first key" CTA linking to `/settings?tab=api`
   - Use existing email service (Resend) with `lifecycle` template pattern
3. Mark those rows as `notified_at = now()` to prevent re-sends
4. Remove the "Notify Me" button from the API tab (replaced by functional key manager)

## References

- Original issue: GitHub #10
- Existing auth pattern: `apps/api/src/modules/auth/guards/jwt.guard.ts`
- Rate limiting pattern: `apps/api/src/modules/webhooks/webhook-rate-limiter.ts`
- Audit pattern: `apps/api/src/common/interceptors/audit.interceptor.ts`
- MCP SDK docs: @modelcontextprotocol/sdk
- Existing rule creation: `apps/api/src/modules/rules/rules.service.ts:121-175`
- API key UI placeholder: `apps/web/src/components/settings/api-key-manager.tsx`
