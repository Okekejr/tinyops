# Privacy Policy Pages Implementation Log

## Session: 2026-05-01

### Starting
- Implementing from `docs/projects/privacy-policy-pages/implementation-plan.md`
- Branch: `feature/issue-38-privacy-policy-pages` (fresh from origin/main)
- Plan passed 3 rounds of senior/consumer/UX review with 0 remaining findings

### Work Completed

#### Phase 1: Shared Legal Components (DONE)
- Extended GSAPReveal props with `duration`, `ease`, `scrollStart`, `once` (backwards compatible)
- Created: `apps/web/src/hooks/use-scroll-spy.ts` — IntersectionObserver scroll spy with deep-link mount guard
- Created: `apps/web/src/hooks/use-copy-to-clipboard.ts` — clipboard utility with fallback
- Created: `apps/web/src/components/legal/legal-layout.tsx` — two-column layout, mobile/tablet TOC, reading progress
- Created: `apps/web/src/components/legal/legal-sidebar.tsx` — sticky TOC with scroll-spy, subsection handling
- Created: `apps/web/src/components/legal/legal-section.tsx` — section wrapper with GSAP reveal, active highlighting
- Created: `apps/web/src/components/legal/legal-heading.tsx` — heading with hover-reveal copy link
- Created: `apps/web/src/components/legal/reading-progress.tsx` — gradient progress bar, z-51, completion pulse
- Created: `apps/web/src/components/legal/summary-card.tsx` — at-a-glance card with icon
- Created: `apps/web/src/components/legal/back-to-top.tsx` — mobile FAB, reduced motion aware
- Created: `apps/web/src/components/legal/legal-nav.tsx` — cross-document navigation

#### Phase 2: Privacy Policy Content (DONE)
- Rewrote: `apps/web/src/app/(marketing)/privacy/page.tsx` — Server Component with metadata + JSON-LD
- Created: `apps/web/src/app/(marketing)/privacy/privacy-content.tsx` — 908 lines, 17 sections, all data disclosures, GDPR/CCPA rights, FAQ, navbar+footer

#### Phase 3: Terms of Service Content (DONE)
- Rewrote: `apps/web/src/app/(marketing)/terms/page.tsx` — Server Component with metadata + JSON-LD
- Created: `apps/web/src/app/(marketing)/terms/terms-content.tsx` — 747 lines, 16 sections, governing law, IP, termination, all clauses, navbar+footer

#### Phase 4: Navigation & Footer Integration (DONE)
- Both pages have embedded marketing navbar and footer (same pattern as landing page)
- Both pages render LegalNav between content and footer

#### Phase 5: Animations & Interactivity (DONE)
- Scroll-spy wired up in both pages via useScrollSpy
- Reading progress bar rendered in LegalLayout
- GSAP section reveals via LegalSection (once:true)
- Section anchor copy via LegalHeading (icon swap pattern)
- Smooth scroll on TOC click with reduced-motion awareness

#### Phase 6: Mobile & Responsive (DONE)
- Mobile inline TOC with CSS grid-template-rows collapse animation
- Tablet floating TOC button with slide-up panel (includes Back to top)
- BackToTop FAB visible only below md breakpoint
- Responsive typography: text-title → md:text-heading
- Summary card mobile bleed with negative margins

#### Phase 7: Accessibility, SEO & Polish (DONE)
- Print styles added to globals.css (hide interactive elements, show link URLs, black on white)
- JSON-LD structured data on both pages
- ARIA labels on all interactive elements
- Skip to content via #content id on article
- Semantic HTML: article, section, nav with aria-labels
- Focus-visible rings on all buttons
- Reduced motion respected throughout

### Build Status
- No new TypeScript errors (only pre-existing @tinyops/email module resolution error on main)
- No new lint errors (only pre-existing warnings)

### Next Steps
- Await user instruction to commit
