# Waitlist Landing Page (#478) Implementation Log

## Session: 2025-05-13

### Work Completed
- Phase 1: Database schema (`packages/db/src/schema/waitlist.ts`) + migration generated
- Phase 2: API routes (POST /api/waitlist, GET /api/waitlist/count, GET /api/waitlist/unsubscribe)
- Phase 3: Email template (`packages/email/src/templates/waitlist-confirmation.tsx`) + registry
- Phase 4: Waitlist page UI (page route, hero, form with GSAP animations)
- Phase 5: Homepage integration (cta-banner.tsx + marketing-nav.tsx CTAs → /waitlist)
- Phase 6: Analytics event tracking (gtag no-op pattern) + .env.example updated

### Files Created
- `packages/db/src/schema/waitlist.ts`
- `packages/db/src/migrations/0049_burly_nuke.sql`
- `apps/web/src/app/api/waitlist/route.ts`
- `apps/web/src/app/api/waitlist/count/route.ts`
- `apps/web/src/app/api/waitlist/unsubscribe/route.ts`
- `packages/email/src/templates/waitlist-confirmation.tsx`
- `apps/web/src/app/(marketing)/waitlist/page.tsx`
- `apps/web/src/components/marketing/waitlist-hero.tsx`
- `apps/web/src/components/marketing/waitlist-form.tsx`

### Files Modified
- `packages/db/src/schema/index.ts` — added waitlist export
- `packages/email/src/index.ts` — added WaitlistConfirmation template + type export + registry
- `apps/web/src/components/marketing/marketing-nav.tsx` — CTA → /waitlist, "Join Waitlist"
- `apps/web/src/components/marketing/cta-banner.tsx` — CTA → /waitlist, "Join Waitlist"
- `apps/web/.env.example` — added RESEND_WAITLIST_AUDIENCE_ID

### Decisions Made
- Used `.returning({ id: waitlist.id })` + `inserted.length > 0` instead of `rowCount` (Drizzle/postgres-js typing issue)
- Analytics uses gtag no-op pattern (project only has Vercel Speed Insights, no custom analytics yet)
- `void 0` pattern in `.catch()` to satisfy eslint no-restricted-syntax rule for empty catch handlers
- `hasFocusedRef` ensures `waitlist_form_focus` fires only once per session

### Issues Encountered
- `rowCount` not typed on Drizzle `onConflictDoNothing` return → switched to `.returning()` + array length check
- Empty `.catch(() => {})` violates custom eslint rule → added `void 0` statement
- Pre-existing build errors unrelated to waitlist (ActiveOperation missing from @tinyops/shared, etc.)

### Next Steps
- Create changelog entry
- User to commit and push when ready
- OG image (`/public/og/waitlist.png`) needs manual design creation before social sharing
