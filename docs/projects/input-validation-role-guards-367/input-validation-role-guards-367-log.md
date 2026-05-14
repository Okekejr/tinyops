# Input Validation & Role Guards (#367) Implementation Log

## Session: 2026-05-11

### Work Completed

- Phase 1: Role guards & audit decorator on policies controller
  - Added `@Roles('owner', 'admin')` to `retryEvaluation` endpoint
  - Added `@Audit` decorator to `promote` endpoint
  - Added `canRetryEvaluation` and `canPromotePolicy` to `ROLE_PERMISSIONS`

- Phase 2: Zod schemas for mutation endpoints
  - Created: `apps/api/src/modules/rules/dto/rule-body.dto.ts` (ruleBodySchema, hmacToggleSchema)
  - Created: `apps/api/src/modules/packs/dto/activate-pack.dto.ts` (activatePackSchema, activatePrHealthSchema, activateDeploySafetySchema)
  - Created: `apps/api/src/modules/policies/dto/duplicate-policy.dto.ts` (duplicatePolicySchema)
  - Modified: `rules.controller.ts` — create, update, setHmac now use validate()
  - Modified: `packs.controller.ts` — activate now uses schema-based validation
  - Modified: `policies.controller.ts` — duplicate now uses validate()

- Phase 3: Provider enum validation via ParseProviderPipe
  - Created: `apps/api/src/modules/integrations/pipes/parse-provider.pipe.ts`
  - Applied `ParseProviderPipe` to all 12 `:provider` endpoints in integrations.controller.ts
  - Removed redundant inline `validate(providerEnum, provider)` from connect method

- Phase 4: UUID validation with friendly 404
  - Created: `apps/api/src/common/pipes/parse-uuid-or-404.pipe.ts`
  - Applied to: executions/:id (1 endpoint)
  - Applied to: export/:exportId (3 endpoints)
  - Applied to: pr-health findings/:id (3 endpoints) + rules/:ruleId (1 endpoint)

- Phase 5: Frontend PermissionGate + role badge
  - Created: `apps/web/src/components/ui/permission-gate.tsx`
  - Added role badge (as link) to sidebar user info section
  - Wrapped Promote button with PermissionGate in policy detail page
  - Added Retry Evaluation button with PermissionGate in evaluations summary bar

- Phase 6: Error toast enhancements
  - Updated `NOT_FOUND` handler in format-error.ts to pass through server message
  - Role badge in sidebar links to /settings?tab=team

### Decisions Made
- Used `Record<string, unknown>` type assertion for packs validate to avoid Zod union type narrowing issues
- Cast `result` in promote Audit decorator to `{ id?: string }` / `{ name?: string }` since decorator types use `unknown`
- Retry Evaluation button placed in evaluations summary bar (near pass/fail stats) rather than page header

### Verification
- API TypeScript: 0 new errors (4 pre-existing unrelated errors from glob utils)
- Web TypeScript: 0 new errors (1 pre-existing picomatch error)
- ESLint: All modified files pass

### Next Steps
- User to review and decide on commit/push
- Tests should be written for new pipes and PermissionGate component
