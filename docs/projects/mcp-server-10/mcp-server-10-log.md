# MCP Server Implementation Log

## Session: 2026-05-14

### Work Completed
- Phase 1: API Key Infrastructure — COMPLETE
  - Added 4 error codes: API_KEY_INVALID, SCOPE_INSUFFICIENT, API_KEY_EXPIRED, API_KEY_REVOKED
  - Added error actions for new codes
  - Created `packages/shared/src/types/api-key.ts` (ApiKeyScope, ApiKey, CreateApiKeyInput, ApiKeyCreatedResponse)
  - Created `packages/shared/src/validation/api-key-schema.ts` (createApiKeySchema, rotateApiKeySchema)
  - Added barrel exports to `packages/shared/src/index.ts`
  - Added `maxApiKeys` and `maxApiCallsPerMinute` to all tiers in PLAN_LIMITS
  - Created `packages/db/src/schema/api-keys.ts` (api_keys table with indexes)
  - Added `source` varchar(20) column to rules table
  - Exported api-keys from `packages/db/src/schema/index.ts`
  - Created `apps/api/src/common/services/org-plan.service.ts`
  - Created `apps/api/src/modules/api-keys/api-keys.service.ts`
  - Created `apps/api/src/modules/api-keys/api-key-rate-limiter.ts`
  - Created `apps/api/src/modules/auth/guards/api-key.guard.ts`
  - Created `apps/api/src/modules/api-keys/api-keys.controller.ts`
  - Created `apps/api/src/modules/api-keys/api-keys.module.ts`
  - Registered ApiKeysModule in app.module.ts
  - Generated migration: `0052_optimal_red_shift.sql`
  - All packages compile cleanly (only pre-existing AWS SDK issue remains)

### Commits
- (pending user instruction — do NOT commit without explicit permission)

### Decisions Made
- Used HttpStatus.TOO_MANY_REQUESTS instead of raw 429 for type safety
- deletionStatus default is 'active' (not null), so guard checks against 'pending_deletion' string value

### Issues Encountered
- None — all code compiled on first attempt

- Phase 2: MCP Server Package — COMPLETE
  - Created `packages/mcp-server/package.json` with bin, deps
  - Created `packages/mcp-server/tsconfig.json`
  - Created `packages/mcp-server/src/index.ts` (stdio entry point)
  - Created `packages/mcp-server/src/client.ts` (TinyOpsClient + McpToolError)
  - Created `packages/mcp-server/src/util.ts` (ToolHandler, formatResult, formatError)
  - Created `packages/mcp-server/src/tools/handlers.ts` (12 tool handlers)
  - Created `packages/mcp-server/src/tools/index.ts` (TOOL_DEFINITIONS + registerTools)
  - Created `packages/mcp-server/src/resources/index.ts` (4 MCP resources)
  - Created `apps/api/src/modules/mcp/mcp.service.ts` (full MCP business logic)
  - Created `apps/api/src/modules/mcp/mcp.controller.ts` (@Public + ApiKeyGuard)
  - Created `apps/api/src/modules/mcp/mcp.module.ts`
  - Modified `apps/api/src/common/interceptors/audit.interceptor.ts` (MCP attribution)
  - Modified `apps/api/src/modules/rules/rules.service.ts` (findByOrg filter param)
  - Registered McpModule in app.module.ts
  - All packages compile cleanly

- Phase 3: Dashboard UI — COMPLETE
  - Rewrote `apps/web/src/components/settings/api-key-manager.tsx` (full CRUD, table, dialogs)
  - Created `apps/web/src/components/settings/api-key-create-modal.tsx` (2-step, copy, download)
  - Created `apps/web/src/components/settings/mcp-connection.tsx` (tabbed setup guide)
  - Updated `apps/web/src/components/settings/api-tab.tsx` (reordered components)
  - Created `apps/web/src/hooks/use-api-keys.ts` (useApiKeys, useCreateApiKey, useRevokeApiKey, useRotateApiKey)
  - Modified `apps/web/src/lib/api-client.ts` (added API key CRUD methods)
  - Added `source` field to `packages/shared/src/types/rule.ts` Rule interface
  - Added MCP badge to rules list page (`apps/web/src/app/(dashboard)/rules/page.tsx`)
  - Fixed `as const` type error in SCOPES (added `badge: null` to entries without badge)
  - Web app type-checks clean

### Commits
- (pending user instruction — do NOT commit without explicit permission)

### Decisions Made
- Used HttpStatus.TOO_MANY_REQUESTS instead of raw 429 for type safety
- deletionStatus default is 'active' (not null), so guard checks against 'pending_deletion' string value
- Used purple badge color for MCP source indicator (differentiates from accent-colored "PR Health" badge)
- Added `badge: null` to SCOPES entries without a badge to satisfy `as const` type inference

### Issues Encountered
- `as const` on SCOPES array caused TS error when only one entry had `badge` — fixed by adding `badge: null` to others
- Pre-existing AWS SDK module error in suggestions-ai.service.ts — unrelated, not caused by our changes

### Next Steps
- Run ESLint to verify no lint issues
- Tests (unit + integration) for all 3 phases
- Changelog entry generation (plan specifies Include entry: Yes)
- Do NOT commit or push without explicit user permission
