# Issue #179 Email Redesign Implementation Log

## Session: 2026-05-01

### All Phases Complete

**Phase 1: Component Design System Overhaul**
- `alert-box.tsx` — removed border-left, added severity icons (✕/⚠/ℹ), full 8px border-radius, 1px severity-colored border
- `cta-button.tsx` — added `showUrl` prop (default false), URL preview now conditional
- `status-indicator.tsx` — replaced ● dot with status-specific icons (✓/⚠/✕/ℹ/●)
- `layout.tsx` — added `frequencyOptions` prop with inline Immediate/Daily/Never toggle links
- `styles.ts` — updated hr divider color to `borderSubtle`

**Phase 2: New Components**
- Created `progress-bar.tsx` — horizontal bar with auto-coloring, 0%/100% edge cases
- Created `step-list.tsx` — numbered steps with accent colors, empty array guard
- Exported both from `index.ts`

**Phase 3: New Templates**
- Created `password-reset.tsx` — Vercel-minimal, showUrl CTA, expiry note
- Created `oauth-login-help.tsx` — provider-aware, info AlertBox, CTA button
- Created `rule-execution.tsx` — branded wrapper, viral footer, CAN-SPAM opt-out
- Registered all 3 in `index.ts` (imports, exports, types, registry)

**Phase 4: Template-Specific Redesigns**
- `welcome.tsx` — replaced inline steps with StepList
- `payment-failed.tsx` — added ProgressBar for attempt visualization
- `usage-limit.tsx` — added ProgressBar below MetricRow
- `cost-guard-alert.tsx` — added ProgressBar for budget consumption
- `plan-change.tsx` — replaced AlertBox/green-plus with DataCard ✓/✕ feature comparison
- `pr-health-digest.tsx` — repos wrapped in DataCard with Dividers
- `daily-digest.tsx` — section headers styled as badge pills

**Phase 5: Infrastructure Refactors**
- `forgot-password/route.ts` — replaced raw fetch with @tinyops/email sendEmail + templates
- `apps/web/package.json` — added @tinyops/email dependency
- `email.provider.ts` — replaced raw HTTP with sendTemplateEmail('rule-execution')
- `unsubscribe.controller.ts` — added @Get frequency change endpoint with redirect
- `notifications.service.ts` — wired frequency URL construction into email data
- `pr-health-digest.service.ts` — replaced plain text with PrHealthDigest template

**Phase 6: Plain-Text Fallback + Polish**
- `client.ts` — added plainText rendering + `text` field in Resend send
- `logo.tsx` — changed alt="" to alt="TinyOps"

**Phase 7: Tests**
- `package.json` — added vitest + react-dom, test scripts
- Created `vitest.config.ts`
- Created `components.test.tsx` — 22 tests for AlertBox, CtaButton, StatusIndicator, ProgressBar, StepList
- Created `templates.test.tsx` — 76 tests (4 per template × 19 templates)
- **98 tests, all passing**

### Decisions Made
- Used `sendTemplateEmail` instead of `createElement` in API code to avoid React dependency in apps/api
- Added `react-dom: ^18.3.1` to match react version (react-email pulled in react-dom 19)
- Fixed CtaButton children type: template literal instead of JSX interpolation for string prop
- Test assertions use `word-break` CSS presence to detect URL preview (not URL text, which is also in href)

### Issues Encountered
- API typecheck: `email.provider.ts` importing React. Resolved via `sendTemplateEmail` (no React needed)
- React version mismatch: react-dom 19 vs react 18. Resolved by adding react-dom 18 as explicit dep
- Test assertion: `2.` not found due to React comment nodes `2<!-- -->.`. Resolved with regex match

### Verification
- `pnpm --filter @tinyops/email typecheck` ✓
- `pnpm --filter @tinyops/email build` ✓
- `pnpm --filter @tinyops/email test` ✓ (98/98)
- `pnpm --filter @tinyops/web lint` ✓
- `npx tsc --noEmit --project apps/api/tsconfig.json` ✓
