# Fix GET Frequency Mutation (#331) Implementation Log

## Session: 2026-05-08

### Starting State
- Branch: `feature/issue-331` (fresh from main)
- Plan reviewed and approved through 3 review loops + codebase audit
- No prior implementation work

### Work Completed
- Phase 1: Backend changes complete
  - `constants.ts`: Added `VALID_FREQUENCIES` constant + `ValidFrequency` type, expanded `CATEGORY_LABELS` to all 13 categories
  - `unsubscribe.controller.ts`: Replaced mutating GET with safe GET (content negotiation: HTML Accept -> 302 redirect, JSON Accept -> confirmation data). Added new POST endpoint with idempotency check. Updated `queuePreferenceChangeAlert` to accept `options?: { token?, previousFrequency? }` and compute `undoUrl`.
  - `notifications.service.ts`: Changed `immediateUrl`/`digestUrl` from API endpoints to frontend confirmation page URLs. Removed local `VALID_FREQUENCIES` declaration, now imports from constants.
  - `pr-health-digest.service.ts`: Fixed inconsistent URLs (still pointed to API) to match the new frontend pattern.
- Phase 2: Frontend confirmation page complete
  - Created `apps/web/src/app/unsubscribe/[token]/confirm/page.tsx` with all states: loading skeleton, confirm, already_at_target, success (with undo), and 6 error states (missing_params, expired_token, invalid_params, mandatory, rate_limited, network)
  - Includes Suspense boundary, aria-live regions, focus management, button debounce, rate limit countdown
- Phase 3: Email template update complete
  - Added `undoUrl?: string | null` to `PreferenceChangeAlertProps`
  - Added conditional undo link rendering in email body
  - Updated PreviewProps to demonstrate undoUrl

### Review Fixes Applied
- **Security (WARNING)**: Moved param validation before redirect branch in GET handler — prevents unvalidated values in redirect URL
- **Accessibility (Moderate Friction)**: Added `headingRef` with `useEffect` focus management on state transitions
- **UX (NIT)**: Fixed stale `confirmData.targetFrequency` after undo — now correctly shows restored frequency
- **Consistency (MEDIUM)**: Fixed `pr-health-digest.service.ts` URLs still pointing to API
- **Polish (NIT)**: Added `undoUrl` to email template PreviewProps for dev visibility

### Commits
- (not yet committed per user instruction)

### Decisions Made
- Used `@Res()` without passthrough for GET handler (matches existing pattern, avoids double-send)
- Content negotiation: prefetchers get harmless JSON, browsers get 302 redirect
- Undo flow reuses the same confirmation page with previous frequency as param
- Moved validation before redirect to prevent unvalidated params in Location header
- `disableUrl` "Never" link is a pre-existing bug (no GET handler for that route) — out of scope for #331

### Issues Encountered
- Pre-existing TS errors in web app (billing types from other PRs) - unrelated to our changes
- All new code passes lint and typecheck cleanly
- `disableUrl` discovered as pre-existing bug — emails link to POST-only route, browsers would 404. Not introduced by this fix.

### Endpoint Testing Results
All endpoints verified with valid and invalid tokens:
- GET with `Accept: application/json` → JSON confirmation data (no mutation)
- GET with `Accept: text/html` → 302 redirect to frontend (valid params only)
- GET with `Accept: */*` / no Accept → JSON (safe for prefetchers)
- POST with valid token → mutation + success response with undo metadata
- POST same frequency → idempotent response (no DB write)
- POST invalid frequency/category → 400 errors
- Invalid/expired token → 404 on both GET and POST
- All 1566 existing tests pass

### Next Steps
- No DB migration needed (purely behavioral changes)
- Commit when user gives explicit instruction
