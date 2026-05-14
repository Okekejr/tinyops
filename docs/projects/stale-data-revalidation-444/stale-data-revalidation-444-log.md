# Stale Data Revalidation (#444) Implementation Log

## Session: 2026-05-13

### Work Completed

**Phase 1: Data Correctness & Safety**
- Modified: `apps/web/src/hooks/use-pr-scan-polling.ts` — replaced `cancelOrgScan()` with `forceCancelScan()`
- Modified: `apps/web/src/app/(dashboard)/integrations/page.tsx` — replaced fake Math.sin sparkline generation with null for all entries
- Modified: `apps/web/src/components/integrations/connected-card.tsx` — updated empty state text to "Health trend data coming soon"
- Modified: `apps/web/src/components/integrations/health-detail.tsx` — deleted HealthEvent interface, MOCK_EVENTS constant, timeRange state, time range selector UI, and Recent Events section. Removed unused `Clock` and `cn` imports.

**Phase 2: Revalidation & Freshness**
- Modified: `apps/web/src/components/integrations/observability-dashboard.tsx` — added `tinyops:integrations-changed` event listener that clears cache and refetches
- Modified: `apps/web/src/components/integrations/health-transition-history.tsx` — added event listener for immediate refetch on integration changes
- Modified: `apps/web/src/components/notifications/notification-health-widget.tsx` — replaced single-fetch with polling (60s) + visibility change + event listener + error state + freshness indicator + revalidation border pulse
- Modified: `apps/web/src/components/dashboard/integration-health-widget.tsx` — added event listener, replaced silent `.catch(() => void 0)` with `console.error`

**Phase 3: Premium UX Polish**
- Modified: `apps/web/src/components/integrations/connected-card.tsx` — enhanced MiniSparkline with gradient fill + draw-in animation (motion.path pathLength), added SVG skeleton loading state, added dashed-line empty state
- Modified: `apps/web/src/components/ui/status-pulse.tsx` — added `transition-colors duration-300` for smooth state morphs
- Modified: `apps/web/src/app/(dashboard)/integrations/page.tsx` — replaced StaggerItem with motion.div + AnimatePresence for exit animations on disconnect, added `useReducedMotion()` to IntegrationsPage
- Modified: `apps/web/src/components/integrations/observability-dashboard.tsx` — added AnimatePresence + timing imports, uptime counter animation with key-based slide, revalidation gradient sweep bar, relative positioning on container
- Modified: `apps/web/src/components/integrations/health-transition-history.tsx` — added StaggerList/StaggerItem for timeline entry animations
- Modified: `apps/web/src/components/integrations/health-detail.tsx` — added Escape key dismissal with useRef pattern for onClose stability

**Changelog**
- Created: `apps/web/content/updates/2026-05-13-fix-stale-health-data.md`

### Decisions Made
- Added `useReducedMotion()` to `IntegrationsPage` component (line 212) since the existing call was in `DisconnectModal` which is a separate function — not in scope for the card fan section
- Removed `cn` import from health-detail.tsx since it was only used by the deleted time range selector and mock events sections
- Removed `Clock` import from health-detail.tsx since it was only used by the deleted mock events section

### Issues Encountered
- Build failed because `prefersReducedMotion` was referenced in IntegrationsPage but only defined in DisconnectModal (a sibling function). Fixed by adding the hook call to IntegrationsPage.

### Verification
- `pnpm --filter @tinyops/web build` — PASS
- `pnpm --filter @tinyops/web lint` — PASS (only pre-existing warnings)
- All success criteria checks — PASS

### Next Steps
- All phases complete. Ready for commit when user gives the go-ahead.
