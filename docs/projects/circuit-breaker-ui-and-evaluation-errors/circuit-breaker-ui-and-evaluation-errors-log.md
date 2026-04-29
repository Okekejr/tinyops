# Circuit Breaker UI & Evaluation Errors — Implementation Log

## Session: 2026-04-29

### Starting Point
- Branch: `feature/circuit-breaker-ui-and-evaluation-errors`
- Plan reviewed and approved (0 blockers, 0 warnings after iteration 2)
- No prior implementation work — starting fresh from Phase 1

### Work Completed

- **Phase 1: Schema Migration**
  - Added `status` varchar(20) + `errorMessage` text to `policy_evaluations`
  - Added `circuitBreakerTripCount` integer to `policies`
  - Added composite index `idx_policy_evals_status` on (policyId, status)
  - Generated migration `0015_deep_killmonger.sql`
  - Modified: `packages/db/src/schema/policy-evaluations.ts`, `packages/db/src/schema/policies.ts`

- **Phase 2: Backend**
  - Added `evalStart` timestamp at top of per-policy callback
  - Timeout handler now inserts evaluation row with `status: 'timeout'`
  - Circuit breaker skip now inserts evaluation row with `status: 'circuit_breaker_skip'`
  - Fail-open catch now inserts evaluation row with `status: 'error'` + captured error message
  - `tripCircuitBreaker` now increments `circuitBreakerTripCount`
  - Added `resetCircuitBreaker` method (zeros tripAt, tripCount, errorCount)
  - Added `POST :id/reset-circuit-breaker` endpoint with audit logging
  - Added `GET attention-count` endpoint for sidebar badge
  - Added `POST validate-conditions` endpoint for pre-flight validation
  - Added `validateConditionProviders` method with single-fetch optimization
  - Injected `IntegrationsService` into `PoliciesService`
  - Updated fail-open commit status description
  - Modified: `enforcement.service.ts`, `policies.service.ts`, `policies.controller.ts`

- **Phase 3: Shared Types**
  - Added `EvaluationStatus` type union
  - Added `status` + `errorMessage` to `PolicyEvaluation` interface
  - Added `circuitBreakerTripCount` to `Policy` interface
  - Added `resetCircuitBreaker`, `getPolicyAttentionCount`, `validatePolicyConditions` to api-client
  - Modified: `packages/shared/src/types/policy.ts`, `apps/web/src/lib/api-client.ts`

- **Phase 4: Check History Error Rows**
  - Replaced `EvaluationRow` with error-aware version (div+onClick pattern, not Link/div)
  - Error rows: amber AlertCircle, "error" badge, "auto-passed" badge, monospace error message
  - Skip rows: grey PauseCircle, "skipped" badge, 60% opacity
  - Added `useMemo` summary bar (single-pass counting)
  - Fixed empty state: "No successful checks yet" when errorCount > 0

- **Phase 5: Enhanced Detail Page**
  - Circuit breaker banner with Framer Motion opacity pulse (not animate-ping)
  - Progress bar with Tooltip showing exact reset time
  - "Reset now" button with post-reset guidance toast
  - "View errors" link switches to evaluations tab
  - Escalation: trip count > 1 shows "Check integration settings" link
  - Fixed 4-column stat grid (error card always renders, muted "0" state)
  - Clickable error stat card with error rate %
  - Compliance footnote "of X evaluated" when errors exist
  - Erroring banner has "Check integrations" secondary action
  - Banner has `role="status"` for screen reader

- **Phase 6: Policies List + Sidebar**
  - HealthIndicator shows static ring (fade-in on mount) for circuit-breaker
  - Circuit-breaker rows get subtle amber background tint
  - Sidebar attention badge with `aria-label` and 60s polling

- **Phase 7: Policy Health**
  - Escalation: tripCount >= 3 switches to red/danger styling
  - Erroring tooltip includes circuit breaker explainer text

- **Phase 8: Pre-flight Validation**
  - Validation effect with 500ms debounce on condition changes
  - Warning display with "Go to Integrations" link
  - Warnings are informational, don't block creation

### Verification
- `pnpm --filter @tinyops/db build` — PASS
- `pnpm --filter @tinyops/shared build` — PASS
- `pnpm --filter @tinyops/api build` — PASS
- `pnpm --filter @tinyops/web build` — PASS
- Migration SQL verified: 2 ALTER TABLEs + 1 CREATE INDEX

### Decisions Made
- Placed `validate-conditions` and `attention-count` endpoints in Phase 2 alongside other controller changes (rather than deferring to Phase 8) to avoid partial build failures from the controller referencing methods that don't exist yet

### Next Steps
- Migration not applied to remote DB (requires explicit instruction)
- No commits made (per user preference — awaiting explicit instruction)
- Ready for manual QA testing
