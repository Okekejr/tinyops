# Frontend Perf & Caching #503 Implementation Log

## Session: 2026-05-14

### Work Completed
- Phase 1: Added Cache-Control headers to changelog and waitlist API routes
- Phase 2: Added fixed-height CTA containers (h-12/h-9) and dimmed full-button skeletons to pricing page
- Phase 3: Moved keyframes to globals.css, removed 'use client' and dangerouslySetInnerHTML from TextGradient and InfiniteMarquee
- Phase 3 bonus: Added configurable aria-label prop to InfiniteMarquee, updated integration-grid consumer

### Files Modified
- `apps/web/src/app/api/changelog/latest/route.ts` — Added Cache-Control headers
- `apps/web/src/app/api/waitlist/count/route.ts` — Added Cache-Control headers
- `apps/web/src/app/(marketing)/pricing/page.tsx` — Fixed-height containers, dimmed button skeletons
- `apps/web/src/app/globals.css` — Added gradient-shift and marquee-scroll keyframes + reduced-motion rule
- `apps/web/src/components/motion/text-gradient.tsx` — Removed 'use client', dangerouslySetInnerHTML
- `apps/web/src/components/motion/infinite-marquee.tsx` — Removed 'use client', dangerouslySetInnerHTML, added aria-label prop
- `apps/web/src/components/marketing/integration-grid.tsx` — Added descriptive aria-label to InfiniteMarquee

### Verification
- TypeScript: PASS (tsc --noEmit exits clean)
- ESLint: PASS (no lint errors on changed files)
- Build: Pre-existing error in rules/page.tsx:391 (unrelated to our changes)

### Decisions Made
- Used h-9 (not h-10) for paid plan CTA containers — matches Button size="md" actual height
- Placed keyframes inside @layer utilities block for consistency with existing animations
- Placed reduced-motion rule outside @layer (same pattern as other animation reduced-motion blocks in the file)
- Kept dimmed full-button skeleton approach (opacity-40 + animate-pulse with real text) instead of thin bar

### Phase 4 Status
- GitHub issue comment with false positive evidence: PENDING (requires explicit user instruction to post)

### Next Steps
- Phase 4: Comment on issue #503 to close false positives (activity feed, useGitHubRepos)
- Commit and push when user instructs
