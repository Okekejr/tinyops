## AI Context Summary

- **Purpose**: Align `SuggestionAcceptResponse` shared type with the actual API contract and wire it through the stack
- **Use When**: Implementing issue #509 — type alignment for suggestion acceptance response
- **Key Components**: `packages/shared/src/types/suggestions.ts`, `apps/web/src/lib/api-client.ts`, `apps/api/src/modules/suggestions/suggestions.service.ts`
- **Critical Dependencies**: None — `@tinyops/shared` is already a dependency of both `apps/api` and `apps/web` (confirmed via existing imports)
- **Common Patterns**: Shared type as single source of truth, imported by both API and frontend
- **Related Files**: `docs/projects/suggestions-error-handling-497/implementation-plan.md`

# Align SuggestionAcceptResponse Types (Issue #509)

## Skills To Be Used

None — this is a pure type fix verified by TypeScript compilation. No runtime tests required.

## Overview

The shared type `SuggestionAcceptResponse` defines fields (`createdRuleId`, `suggestion`, `ruleName`) that don't match what the API actually returns (`{ ruleId: string }`). The type is exported from `@tinyops/shared` but never imported anywhere — it's dead code that drifted from the implementation. This plan fixes the type to match reality and wires it as the single source of truth for the accept response across all layers.

## Current State Analysis

### Key Discoveries:
- **Shared type** (`packages/shared/src/types/suggestions.ts:69-73`): defines `{ suggestion: AISuggestion; createdRuleId: string; ruleName: string }`
- **Service return** (`apps/api/src/modules/suggestions/suggestions.service.ts:127`): returns `Promise<{ ruleId: string } | { error: string; code: number }>`
- **API client** (`apps/web/src/lib/api-client.ts:1407-1408`): types response as `{ ruleId: string }` inline
- **Frontend consumer** (`apps/web/src/components/suggestions/customize-rule-sheet.tsx:27`): uses `result.ruleId`
- **Import check**: `SuggestionAcceptResponse` is exported from `@tinyops/shared` (index.ts:70) but **never imported** by any consumer
- **Test file check**: No `.spec.ts` or `.test.ts` files reference `createdRuleId` or `SuggestionAcceptResponse` — no test breakage risk
- The actual contract `{ ruleId: string }` is consistent across service → controller → client → UI

## What We're NOT Doing

- Changing runtime behavior (the API response stays `{ ruleId: string }`)
- Adding new fields to the response
- Modifying the database schema
- Changing the controller logic
- Adding a changelog entry (internal type fix, no user-facing change)

## Implementation Approach

Two-phase approach: Phase 1 updates the shared type definition to match reality, Phase 2 wires it into the API client and service as the canonical type. This ensures future developers import the shared type rather than re-inventing inline types.

## Phase 1: Fix the Shared Type

### Overview
Update `SuggestionAcceptResponse` to match the actual API contract.

### Implementation:

#### 1. Update shared type definition
**File**: `packages/shared/src/types/suggestions.ts`
**Changes**: Replace the stale interface with the actual contract

```typescript
// Before (lines 69-73):
export interface SuggestionAcceptResponse {
  suggestion: AISuggestion;
  createdRuleId: string;
  ruleName: string;
}

// After:
export interface SuggestionAcceptResponse {
  ruleId: string;
}
```

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/shared build` passes
- [x] No TypeScript errors in the shared package

---

## Phase 2: Wire the Shared Type as Single Source of Truth

### Overview
Import and use `SuggestionAcceptResponse` in the API client and service instead of inline types.

### Implementation:

#### 1. Update API client to use shared type
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Replace inline `{ ruleId: string }` with imported `SuggestionAcceptResponse`

```typescript
// Before (line 1407-1408):
acceptSuggestion: (id: string) =>
  request<{ ruleId: string }>(`/api/suggestions/${id}/accept`, { method: 'POST' }),

// After:
acceptSuggestion: (id: string) =>
  request<SuggestionAcceptResponse>(`/api/suggestions/${id}/accept`, { method: 'POST' }),
```

The existing import at line 2 of `api-client.ts` already imports from `@tinyops/shared` as a type import. Add `SuggestionAcceptResponse` to this import:

```typescript
import type { ..., SuggestionAcceptResponse } from '@tinyops/shared';
```

#### 2. Update service return type to reference shared type
**File**: `apps/api/src/modules/suggestions/suggestions.service.ts`
**Changes**: Replace inline return type with shared type

```typescript
// Before (line 127):
async accept(orgId: string, id: string, userId: string): Promise<{ ruleId: string } | { error: string; code: number }> {

// After:
async accept(orgId: string, id: string, userId: string): Promise<SuggestionAcceptResponse | { error: string; code: number }> {
```

The service already imports types from `@tinyops/shared` at lines 6-15. Add `SuggestionAcceptResponse` to the existing type import:

```typescript
import type {
  AISuggestion,
  SuggestionListResponse,
  SuggestionSource,
  SuggestionTrigger,
  SuggestionCategory,
  SuggestionStatus,
  SuggestionEvidence,
  SuggestedRuleConfig,
  SuggestionAcceptResponse,
} from '@tinyops/shared';
```

### Tests (write alongside implementation — TDD):

#### Type Verification:
- No unit tests needed — this is a pure type change with zero runtime impact
- TypeScript compilation across all packages serves as the test

### Success Criteria:

#### Automated Verification:
- [x] `pnpm --filter @tinyops/shared build` passes
- [x] `pnpm --filter @tinyops/web build` passes (or `tsc --noEmit`) — no errors related to our changes
- [x] `pnpm --filter @tinyops/api build` passes (or `tsc --noEmit`) — no errors related to our changes
- [x] `pnpm lint` passes (no unused imports, no type errors)
- [x] Frontend code (`customize-rule-sheet.tsx`) still compiles — `result.ruleId` resolves correctly against `SuggestionAcceptResponse`

#### Manual Verification:
- [x] `grep -r "createdRuleId" --include="*.ts" --include="*.tsx"` returns zero matches in source files (excluding docs/)

---

## Testing Strategy

This is a pure type alignment — no runtime behavior changes. TypeScript compilation across all three packages (shared, web, api) is the complete verification. If `tsc --noEmit` passes in all packages, the fix is correct.

## Performance Considerations

None — zero runtime impact. This only affects compile-time type checking.

## Quality Rules Compliance

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | No | No DB operations |
| QR-002: All queries must have limits | No | No queries |
| QR-003: No raw parseInt | No | No parsing |
| QR-004: JSONB typed access | No | No JSONB changes |
| QR-012: No hardcoded string literals | No | No string comparisons added |
| QR-013: Centralized config | No | No env access |

No quality rules are implicated by this change.

## ESLint Rules Compliance

No new code patterns are introduced. The change is type-only — all ESLint rules pass trivially.

## Changelog

**Include entry:** No
**Reason:** Internal type maintenance with no user-facing change, no runtime behavior difference, and no API contract modification.

## References

- Original ticket: GitHub issue #509
- Deferred from: `docs/projects/suggestions-error-handling-497/implementation-plan.md`
- Shared type: `packages/shared/src/types/suggestions.ts:69-73`
- API service: `apps/api/src/modules/suggestions/suggestions.service.ts:127`
- API client: `apps/web/src/lib/api-client.ts:1407-1408`
- Frontend consumer: `apps/web/src/components/suggestions/customize-rule-sheet.tsx:27`
