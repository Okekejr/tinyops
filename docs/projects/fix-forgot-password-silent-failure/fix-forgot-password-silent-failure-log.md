# Fix Forgot Password Silent Failure — Implementation Log

## Session: 2026-05-02

### Starting Point
- Branch: `fix/issue-212-forgot-password-missing-await`
- All 7 phases unimplemented
- Plan reviewed, audited, and approved through 3 iterations of 4 parallel reviews + codebase audit

### Work Completed
- Phase 1: Rewrote `apps/web/src/app/api/auth/forgot-password/route.ts` — await processReset with 1.5s timing padding, structured error logging, rate limit filters by `used: false`, token cleanup on email failure, IP rate limit returns 429
- Phase 2: Created `apps/web/src/app/(auth)/_components/auth-error-alert.tsx` — brand-compliant error component with bg-danger/5 + ring-1, role="alert" only
- Phase 2: Updated `apps/web/src/app/(auth)/login/page.tsx` — replaced border-l-4 with AuthErrorAlert, h-10→h-11, Button rightIcon prop, removed AlertCircle import
- Phase 2: Updated `apps/web/src/app/(auth)/signup/page.tsx` — same treatment: AuthErrorAlert, h-11, Button rightIcon, text-xs for actionable links
- Phase 3: Full rewrite of `apps/web/src/app/(auth)/forgot-password/page.tsx` — AnimatePresence, resend with cooldown/loading/error, email typo recovery, shield pulse animation, reduced motion support, persistent aria-live region, focus management
- Phase 4: Full rewrite of `apps/web/src/app/(auth)/reset-password/page.tsx` — cancellable auto-redirect (5s), resend error handling, AuthErrorAlert, h-11, autocomplete="new-password", password strength a11y, "Back to sign in" standardization
- Phase 5: Login Button fix done as part of Phase 2
- Phase 6: Updated `packages/email/src/templates/password-reset.tsx` — added userEmail prop + cross-device note. Updated API route to pass userEmail.

### Type Check Results
- Rebuilt @tinyops/email package to propagate new PasswordResetProps
- Fixed redirectTimer.current readonly issue (MutableRefObject pattern)
- Zero type errors in all changed files
- All pre-existing lint warnings are unrelated (img tags, external hook deps)

### Issues Encountered
- `useRef<ReturnType<typeof setTimeout>>(null)` creates a read-only ref in React 18+ types → Fixed by using `useRef<ReturnType<typeof setTimeout> | null>(null)` which creates a mutable ref
- Email package needed rebuild after adding `userEmail` prop to propagate the type change

### Phase 7: Tests
- Created `apps/web/src/app/api/auth/forgot-password/route.test.ts` — 11 tests for backend: timing, email send, anti-enumeration, GitHub-only account, token cleanup, double cleanup failure, rate limit, IP rate limit 429, masked email logging
- Created `apps/web/src/app/(auth)/forgot-password/page.test.ts` — 20 tests: email validation, mailLink detection (Gmail/Outlook/Yahoo/unknown), mailto construction, HTTP status differentiation, resend cooldown logic
- Created `apps/web/src/app/(auth)/reset-password/page.test.ts` — 18 tests: password validation, error code mapping, inline resend detection, auto-redirect cancellation, resend error handling

### Test Results
- All 113 tests pass (49 new + 64 existing, 0 failures)
- No regressions in existing tests

### Next Steps
- User to review changes and decide on commit
