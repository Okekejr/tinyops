## AI Context Summary

- **Purpose**: Redesign the dashboard Settings section (Integrations, Teams, Settings pages) with premium UX, fixing all consumer blockers
- **Use When**: Implementing issue #38 dashboard settings redesign phases
- **Key Components**: IntegrationsPage, TeamPage (new route), SettingsPage, ConnectionWizard, ApiKeyManager, PermissionMatrix, SettingsSpotlight, BillingHero, DangerZone
- **Critical Dependencies**: framer-motion, recharts, existing custom command-palette, existing apiClient, existing permissions system
- **Common Patterns**: Framer Motion page transitions, StaggerList/StaggerItem, PageTransition wrapper, apiClient fetch pattern, usePoll hook, semantic color tokens
- **Related Files**: `.context/ux-review-settings.md`, `.context/consumer-review-settings.md`, `apps/web/src/app/(dashboard)/settings/page.tsx`, `apps/web/src/app/(dashboard)/integrations/page.tsx`

# Dashboard Settings Section Redesign — Implementation Plan

**Branch**: `feature/issue-38-dashboard-settings`
**Issue**: #38 — Premium Dashboard Redesign (Settings Phase)

## Skills To Be Used

- **manage-tests**: Use when implementing test files for each phase

## Overview

Redesign the three Settings-section pages (Integrations, Teams, Settings) into a premium, polished dashboard experience. This addresses the top consumer blockers (broken deep-linking, no API key management, credential-only connection flow, mailto deletion) while introducing premium UX patterns (tiered integration cards with health sparklines, bento overview grids, settings spotlight search, visual permissions matrix).

## Current State Analysis

### Settings Page (`apps/web/src/app/(dashboard)/settings/page.tsx`)
- **1,483 lines** — monolithic file containing 7 tab components inline (ProfileTab, OrganizationTab, TeamTab, BillingTab, NotificationsTab, ApiTab, DangerTab)
- Tab state managed via `useState('profile')` — **not synced to URL**, breaking deep-linking
- ProfileTab: solid (dirty-state, Cmd+S, beforeunload, undo toast, password strength)
- OrganizationTab: solid (slug validation, avatar upload, timezone picker, identity preview)
- TeamTab: basic (flat member list, window.confirm for role changes, no search/filter)
- BillingTab: functional (usage meters, plan cards, Stripe portal)
- NotificationsTab: good (channel toggles, test notification, mobile responsive)
- ApiTab: **nearly empty** — just a static webhook URL with copy button (10% complete)
- DangerTab: **mailto: only** — opens email client for deletion request

### Integrations Page (`apps/web/src/app/(dashboard)/integrations/page.tsx`)
- **399 lines** — flat grid of 5 provider cards, all equal size
- ConnectModal: single-step token input, no OAuth flow, no scope validation
- Health status: binary healthy/unhealthy with no detail or history
- No way to update credentials without disconnecting (disables all rules)
- No post-connection onboarding or value demonstration

### Sidebar (`apps/web/src/components/dashboard/sidebar.tsx`)
- Team link points to `/settings?tab=team` (tab within settings, not standalone route)
- Settings section: Integrations, Team, Settings

### Key Discoveries
- Form handling: **no form library** — all manual useState + validation
- Animation: **framer-motion primary** (motion.tsx presets), gsap@3.15.0 available but unused
- Data fetching: **direct apiClient calls** (no React Query), custom `usePoll` hook
- UI components: custom shadcn-inspired components with CVA variants
- Permissions: `usePermissions()` hook with role-based flags (owner/admin/member)
- Color system: semantic CSS variables (`--bg-base`, `--accent`, status colors)

## What We're NOT Doing

- Backend API changes (all UI is frontend mock/scaffold; API endpoints come in a separate PR)
- OAuth flow implementation (requires GitHub App registration; we build the UI wizard with token fallback)
- Real-time collaboration indicators (stretch goal, not in this phase)
- Actual data export functionality (UI only; backend in separate PR)
- Database schema changes (no migrations in this PR)
- Settings change audit trail ("who changed what, when") — tracked in a follow-up issue; requires backend event logging
- Custom role definitions — permissions matrix is read-only reference table; custom roles require schema changes

## Cross-Cutting Design Decisions

### Empty States (applies to every new component)
Every section that fetches or displays data must have a designed empty state:
- Connected integrations: illustration + "Connect your first integration to start monitoring"
- Team members (filtered): "No members match your search" with clear-filters link
- API keys: "No API keys yet. Generate one to integrate TinyOps with your CI/CD." with [Generate] CTA
- Webhooks: "No webhook endpoints. Add one to receive real-time events." with [Add Endpoint] CTA
- Pending invitations: "No pending invitations" (text only)
- Dependency map: "Connect an integration to see how it powers your rules and schedules"

### Error Recovery (applies to every data-fetching component)
Every component that calls apiClient must handle three states:
1. **Loading**: skeleton shimmer matching the component's layout
2. **Success**: render content
3. **Error**: InlineError component with retry button + stale data fallback where possible (e.g., sparkline shows "Health data unavailable" text instead of empty area)

### Mock Data UX Strategy
For features where backend APIs don't yet exist (API keys, webhooks, data export, dependency map):
- Show the **full UI** with real interactions (modals open, forms validate)
- Actions that would persist (Generate Key, Add Endpoint, Export) show a toast: "This feature is coming soon. Your request has been noted."
- No "[Coming Soon]" badges on cards — the UI should feel real and complete, not a demo
- When backend is ready, swap mock handlers for real apiClient calls with zero UI changes

### Contextual Help Links
Every major section includes a "Learn more" link to docs.tinyops.cc:
- Integrations: "Learn about connecting your tools" → /docs/integrations
- API keys: "API documentation" → /docs/api
- Webhooks: "Webhook event reference" → /docs/webhooks
- Permissions: "Understanding roles" → /docs/team/roles
- Billing: "Plans and pricing" → /docs/pricing

### Dirty-State Management for Extracted Tabs
After decomposition (Phase 1), dirty state tracking works via:
- Each tab component accepts `onDirtyChange?: (dirty: boolean) => void` prop (existing pattern)
- Parent settings page maintains a `dirtyTabs: Set<string>` — blocks tab switching with unsaved-changes warning
- `beforeunload` guard fires if any tab is dirty
- Tab switch blocked with inline confirmation: "You have unsaved changes. Discard?" [Discard] [Stay]

### React Error Boundaries
Each major component tree gets a lightweight error boundary:
- Integration cards grid: fallback to "Unable to load integrations" with retry
- Team member list: fallback to "Unable to load team" with retry
- API key/webhook sections: individual fallback per section
- Dependency map: graceful degradation to text list of dependencies
- Use a shared `<SectionErrorBoundary>` component wrapping each section

### Integration Permissions
Integration management (connect, disconnect, update credentials) requires `canManageOrg` permission (owner or admin). The `usePermissions()` hook already provides this flag. Available cards show "Contact an admin to connect" for members.

## Implementation Approach

Split into 7 phases, each producing a self-contained, testable increment. The monolithic settings page gets decomposed into extracted components. Each phase builds on the previous but can be code-reviewed independently.

**Architecture principle**: Extract each tab into its own component file under `components/settings/`, `components/integrations/`, `components/team/`. The page files become thin shells that compose these components.

---

## Phase 1: URL Sync + Settings Decomposition

### Overview
Fix the broken deep-linking (top consumer blocker), extract the monolithic settings page into individual component files, and wire up URL-synced tab navigation.

### Implementation

#### 1. Create URL-synced tab hook
**File**: `apps/web/src/hooks/use-tab-sync.ts` (new)
**Changes**: Custom hook that reads `?tab=` from URL search params and syncs tab state bidirectionally.

```ts
// Reads initial tab from URL, pushes tab changes to URL via router.replace
// Returns [activeTab, setActiveTab]
// Uses useSearchParams() + useRouter() from next/navigation
// Default tab: 'profile'
// Valid tabs validated against allowed set
```

#### 2. Extract tab components into individual files
**Files** (extracted from `settings/page.tsx`):
- `apps/web/src/components/settings/profile-tab.tsx` — ProfileTab (lines 89–461)
- `apps/web/src/components/settings/organization-tab.tsx` — OrganizationTab (lines 463–1014)
- `apps/web/src/components/settings/team-tab.tsx` — TeamTab + ApprovalSettingsSection (lines 1016–1258)
- `apps/web/src/components/settings/billing-tab.tsx` — BillingTab (line 1260) + UsageMeter helper (line 63)
- `apps/web/src/components/settings/api-tab.tsx` — ApiTab (lines 1365–1393)
- `apps/web/src/components/settings/danger-tab.tsx` — DangerTab (lines 1395–1418)

**Note**: `notifications-tab.tsx` already exists as a separate file (`components/settings/notifications-tab.tsx`, imported at line 48). No extraction needed for that tab.

Each file gets its own imports. No logic changes in this step, just extraction.

#### 3. Rewrite settings page as thin shell
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Replace 1,483-line monolith with ~80-line shell that imports tab components and uses `useTabSync`.

```tsx
// Import all tab components
// Use useTabSync('profile', ['profile', 'organization', 'team', ...])
// Maintain dirtyTabs: Set<string> — each tab reports via onDirtyChange callback
// Tab switch handler: if current tab is dirty, show inline confirmation before switching
// beforeunload guard: fires if any tab in dirtyTabs set
// Render sidebar nav + active tab component
// URL changes trigger tab switch and vice versa
```

#### 4. Update sidebar team link
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Line 87 — change Team href from `/settings?tab=team` to `/settings?tab=team` (stays same for now; will become `/team` in Phase 3).

### Tests (write alongside implementation — TDD)

#### Unit Tests
- `use-tab-sync`: validates default tab, reads from URL, pushes changes to URL, rejects invalid tab names

#### Integration Tests
- Settings page: renders correct tab based on URL param, tab click updates URL, browser back navigates tabs

### Success Criteria

#### Automated Verification
- [x] `pnpm --filter @tinyops/web build` passes (no type errors)
- [x] `pnpm --filter @tinyops/web lint` passes
- [x] All existing settings functionality preserved after extraction

#### Manual Verification
- [ ] Navigate to `/settings?tab=billing` — billing tab loads directly
- [ ] Click through tabs — URL updates in address bar
- [ ] Browser back/forward navigates between tabs
- [ ] Cmd+S still works in profile/org tabs
- [ ] Unsaved changes bar still appears

---

## Phase 2: Integrations Page Redesign

### Overview
Transform the flat integration grid into a tiered card system with connected integrations prominently displayed (health sparklines, last-sync, event counts) and available integrations grouped by category. Add 3-step connection wizard, credential update flow, and integration health detail.

### Implementation

#### 1. Integration card components
**File**: `apps/web/src/components/integrations/connected-card.tsx` (new)
**Changes**: Premium card for connected integrations.

```
Layout:
  ┌─────────────────────────────────────────────┐
  │  [Logo]  GitHub                    ● Live    │
  │  org/tinyops · 12 repos                     │
  │  ┈┈┈┈┈┈ health sparkline (recharts) ┈┈┈┈┈  │
  │  Last sync: 2m ago · 1.2k events/day        │
  │                                              │
  │  [Configure]  [Update Credentials] ⋯ menu   │
  └─────────────────────────────────────────────┘

Features:
- Health sparkline using recharts (already in deps)
  - Loading: skeleton shimmer (48px height, full width) matching sparkline area
  - Error: text fallback "Health data unavailable" in muted text, no empty chart
  - Hover on sparkline: tooltip showing exact value at that point
- StatusPulse dot for live status (existing component)
- Hover: subtle lift (translateY(-2px)) with 100ms transition delay to prevent flickering + glow intensification
- Overflow menu: Configure, Update Credentials, View Health, Disconnect
  - Update Credentials and Disconnect gated by canManageOrg permission
  - Members see: Configure, View Health only
- No left-border accent (per brand rules) — use background tint for connected state
- aria-label on status badge: "GitHub integration status: connected and healthy"
```

**File**: `apps/web/src/components/integrations/available-card.tsx` (new)
**Changes**: Smaller card for unconnected integrations.

```
Layout:
  ┌──────────────────────────┐
  │  [Logo]  Slack            │
  │  Send alerts to channels  │
  │  Category: Communication  │
  │                           │
  │  [Connect →]              │
  └──────────────────────────┘

Features:
- Grouped by category (Source Control, Communication, Monitoring, CI/CD)
- Category headers between groups
- Hover: border highlight
```

#### 2. Connection wizard (3-step modal)
**File**: `apps/web/src/components/integrations/connection-wizard.tsx` (new)
**Changes**: Multi-step connection flow replacing the single-step ConnectModal.

```
Step 1 — Authorize:
  - Token input (current flow) as primary
  - Scope explanation with checkboxes showing required permissions
  - "Where to find this" help link per provider (links to docs.tinyops.cc/docs/integrations/{provider})
  - Scope validation: if token has wrong scopes, show WHICH are missing (e.g., "Missing: repo, read:org")

Step 2 — Configure:
  - GitHub: repo multi-select with search (empty state: "No repositories found — check token scopes")
  - Slack: channel picker (empty state: "No channels found — ensure bot has channels:read")
  - Others: relevant configuration options
  - "Use defaults" button if no configuration needed (NOT "Skip" — avoids confusion about intent)

Step 3 — Verify:
  - Run health check
  - Show "Here's what TinyOps can now do" based on provider capabilities
  - Success state with connected username/org
  - Post-connection CTA component: "Create your first rule →" button linking to /rules

Abandonment handling:
  - If user has entered any data (token, selections) and clicks backdrop/X/Escape:
    show confirmation: "You haven't finished connecting {provider}. Discard progress?" [Discard] [Continue]
  - No draft persistence to localStorage (tokens are secrets — never persist client-side)

Navigation:
  - Progress bar (3 dots with active state)
  - Back button on steps 2-3
  - AnimatePresence for step transitions
```

#### 3. Credential update flow
**File**: `apps/web/src/components/integrations/update-credentials-modal.tsx` (new)
**Changes**: Modal to update token without disconnecting.

```
- Pre-filled provider name and current connection info
- New token input field
- "Update" validates new token then swaps credentials
- Existing rules remain active (no disconnect/reconnect cycle)
- Error: show specific scope issues
```

#### 4. Integration health detail panel
**File**: `apps/web/src/components/integrations/health-detail.tsx` (new)
**Changes**: Expandable panel or slide-over showing health history.

```
- Event count chart (recharts area chart, 7-day view)
- Last 10 webhook events table (timestamp, event type, status)
- Health status breakdown: distinguishes expired vs rate-limited vs invalid vs network error
- Dependency list: "Connected to 12 rules and 3 schedules"
```

#### 5. Rewrite integrations page
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Full rewrite using new components.

```
Layout:
  PageTransition wrapper
  Page header: "Integrations" + "Connect your dev stack..." + "Learn more →" link to docs

  Section 1 — Connected (conditional):
    If connected integrations exist:
      Section header: "Connected" with count
      StaggerList of ConnectedCards
      Health sparklines loaded via apiClient.getIntegrationHealth()
    If none connected (first-time user):
      Section hidden entirely — Available section takes full focus with a hero prompt:
      "Start by connecting GitHub to unlock PR health checks, deploy safety, and automated rules."

  Section 2 — Available:
    Grouped by category with section headers (Source Control, Communication, Monitoring, CI/CD)
    StaggerList of AvailableCards per category
    Members without canManageOrg see "Contact an admin to connect" instead of [Connect] button

  Modals:
    ConnectionWizard (replaces ConnectModal) — with abandonment confirmation
    UpdateCredentialsModal (new)
    DisconnectModal (existing, kept)
    HealthDetail (slide-over or expanded panel)

  Error boundary:
    SectionErrorBoundary wraps entire card grid — fallback: "Unable to load integrations" + retry
```

#### 6. Provider data enhancement
**File**: `apps/web/src/lib/integration-providers.ts` (new)
**Changes**: Extract provider definitions from page into shared file.

```ts
// Provider metadata with categories
// Categories: 'source-control' | 'communication' | 'monitoring' | 'ci-cd' | 'built-in'
// Add category field to each provider
// Add requiredScopes array for scope validation
// Add capabilities description for post-connection step
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- ConnectedCard: renders health sparkline, status badge, overflow menu
- AvailableCard: renders connect button, category label
- ConnectionWizard: step navigation (forward/back), validates required fields per step, handles success/error states
- UpdateCredentialsModal: validates new token, shows errors, calls update API
- Provider data: all providers have required fields, categories are valid

#### Integration Tests
- Integrations page: connected integrations render above available, categories group correctly
- Connection flow: complete 3-step wizard end-to-end, verify connected card appears

### Success Criteria

#### Automated Verification
- [x] Build passes
- [x] Lint passes
- [x] All new components render without errors

#### Manual Verification
- [ ] Connected integrations show at top with health sparklines
- [ ] Available integrations grouped by category
- [ ] 3-step connection wizard navigates correctly
- [ ] Update credentials modal updates without disconnecting
- [ ] Health detail shows event history and dependency count
- [ ] Hover states: card lifts with glow

---

## Phase 3: Team Page Extraction + Redesign

### Overview
Extract Team from a settings tab into a standalone `/team` route with bento overview header, grouped member list with search/filter, enhanced invite modal, and visual permissions matrix.

### Implementation

#### 1. Team page route
**File**: `apps/web/src/app/(dashboard)/team/page.tsx` (new)
**Changes**: New standalone page.

```
Layout:
  PageTransition wrapper
  Page header: "Team" + member count + [Invite] button

  Bento Overview (3-card grid):
  ┌──────────────────┬──────────────────┬──────────────────┐
  │  8 Members       │  3 Roles         │  2 Pending       │
  │  ████░░░ 8/10    │  Owner (1)       │  Invites         │
  │  seats used      │  Admin (2)       │  sent 2d ago     │
  │                  │  Member (5)      │                  │
  └──────────────────┴──────────────────┴──────────────────┘
  - Seats: progress bar against plan limit
  - Roles: breakdown with counts
  - Pending: invite count with "most recent" timestamp

  Search + Filter bar:
  - Search by name/email
  - Filter by role (All / Owner / Admin / Member)

  Grouped member list:
  - Section headers: "Admins (2)", "Members (5)"
  - MemberRow with inline role dropdown (not window.confirm)
  - Online/offline status dot (mock for now)
  - Pagination/virtual scroll for 50+ members

  Pending Invitations section (if any)

  Permissions Matrix link/expandable
  Approval Settings section (moved from TeamTab)
```

#### 2. Bento overview component
**File**: `apps/web/src/components/team/team-overview.tsx` (new)
**Changes**: 3-card bento grid with seat usage, role breakdown, pending invites.

```
- Uses semantic card styling (bg-surface-secondary/30, border-edge)
- Cards are INTERACTIVE (not static read-only):
  - Seats card: click navigates to billing tab if near limit (>80%), shows "Upgrade to add more" hint
  - Roles card: click scrolls to the member list, pre-filters by that role
  - Pending card: click scrolls to pending invitations section
- Seat usage: animated progress bar (framer-motion) with count-up odometer effect on load
  - At capacity (10/10): warning color + "Upgrade to add more seats" link to billing
  - Over capacity (shouldn't happen, but defensive): danger color + "Exceeds plan limit"
- Role breakdown: mini bar chart or list
- Pending: count + relative timestamp
- Responsive: stacks on single column on mobile
- aria-live="polite" on each card for dynamic count updates
```

#### 3. Enhanced member row
**File**: `apps/web/src/components/team/member-row.tsx` (rewrite)
**Changes**: Replace current 114-line component with enhanced version.

```
- Avatar, Name, Email, Role badge, Last active, Status dot, overflow menu
- Inline role dropdown: click role badge to open select (replaces window.confirm)
  - Role PROMOTION (member → admin): immediate with success toast
  - Role DEMOTION (admin → member): shows confirmation popover listing permissions they'll lose:
    "This will remove: Approve requests, Delete rules, Manage team members"
    [Demote] [Cancel]
  - Success feedback: toast "Emmanuel is now an Admin" with undo action
- Smooth role badge color transition on change (framer-motion layoutId)
- Overflow menu: Change Role, Transfer Ownership, Remove (permission-gated)
- Responsive: hide email on mobile, show in tooltip on tap
```

#### 4. Member search + filter
**File**: `apps/web/src/components/team/member-filter.tsx` (new)
**Changes**: Search input + role filter chips.

```
- Search input with debounce (300ms), auto-focus on mount
- Role filter: All | Owner | Admin | Member (chip buttons)
- Result count: "Showing 5 of 8 members"
- Clear filters button when active
- Empty state: "No members match '{search}'" with [Clear filters] button
```

#### 5. Enhanced invite modal
**File**: `apps/web/src/components/team/invite-modal.tsx` (rewrite)
**Changes**: Upgrade from single email to multi-email with role preview.

```
- Multi-email input: comma/space/enter separated, tag-style display
  - Auto-focus email input on modal open
  - Email validation per tag (visual red border for invalid, tooltip: "Invalid email")
- Role pre-selection: Admin / Member with permission preview panel
- Permission preview: shows what this role can/cannot do (sourced from ROLE_PERMISSIONS)
- "Copy invite link" button as alternative to email
- Optional personal message field
```

#### 6. Visual permissions matrix
**File**: `apps/web/src/components/team/permissions-matrix.tsx` (new)
**Changes**: Role x Permission table.

```
- Rows: Permissions (Create Rules, Edit Own Rules, Edit All Rules, Delete Rules, etc.)
- Columns: Owner, Admin, Member
- Cells: Check (✓) or dash (—)
- Data sourced from packages/shared/src/constants/permissions.ts ROLE_PERMISSIONS
- Expandable/collapsible section on team page (collapsed by default)
- Header text: "Role Permissions Reference" — makes clear this is a reference table, not editable
- Subtle row striping (alternating bg-surface-secondary/20) for readability
- "Learn about roles →" link to docs.tinyops.cc/docs/team/roles
- Accessible: proper <table> with <thead>/<tbody>, scope="col"/"row" headers, aria-labels
```

#### 7. Update sidebar
**File**: `apps/web/src/components/dashboard/sidebar.tsx`
**Changes**: Update Team link.

```diff
- { label: 'Team', href: '/settings?tab=team', icon: Users },
+ { label: 'Team', href: '/team', icon: Users },
```

#### 8. Remove team tab from settings
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Remove 'team' from the tabs array. Add redirect logic.

```
- Remove { id: 'team', ... } from tabs array entirely
- In useTabSync hook: if URL has ?tab=team, redirect to /team via router.replace('/team')
- Delete apps/web/src/components/settings/team-tab.tsx (no longer needed)
- This is a clean redirect — no dead-end "moved" message
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- TeamOverview: renders seat count, role breakdown, pending invites
- MemberRow: inline role dropdown works, overflow menu items permission-gated
- MemberFilter: search filters by name/email, role filter chips work
- InviteModal: multi-email parsing, validates each email, role preview shows correct permissions
- PermissionsMatrix: renders all roles x permissions from ROLE_PERMISSIONS constant

#### Integration Tests
- Team page: loads member list, search filters results, invite modal opens
- Sidebar: Team link navigates to /team

### Success Criteria

#### Automated Verification
- [x] Build passes
- [x] `/team` route resolves
- [x] Lint passes

#### Manual Verification
- [ ] Bento overview shows correct seat/role/invite counts
- [ ] Search filters members in real-time
- [ ] Role filter chips work
- [ ] Inline role dropdown changes role without window.confirm
- [ ] Multi-email invite modal works (comma/space/enter separated)
- [ ] Permissions matrix shows correct data from ROLE_PERMISSIONS
- [ ] Sidebar Team link goes to /team
- [ ] Old /settings?tab=team redirects or shows migration notice

---

## Phase 4: Settings Page Polish — Profile, Org, Billing, Notifications

### Overview
Polish the existing settings tabs: profile completeness ring, enhanced org tab, premium billing hero card with usage meters, and notification channel matrix.

### Implementation

#### 1. Profile completeness indicator
**File**: `apps/web/src/components/settings/profile-tab.tsx`
**Changes**: Add animated SVG completeness ring at top of profile tab.

```
Completeness fields:
- Name set (not default) — 25%
- Avatar uploaded — 25%
- Password set (non-OAuth) or GitHub connected (OAuth) — 25%
- Timezone set — 25%

Ring:
- SVG circle with animated stroke-dashoffset (framer-motion)
- "80% complete" label
- "Add avatar to finish" hint for next action
- Disappears at 100% (replaced with subtle "Profile complete" badge)
- Dismissible: "×" button stores dismissal in localStorage ('tinyops:profile-complete-dismissed')
  - If dismissed, ring hidden regardless of completion %
  - Re-appears only if % drops (e.g., avatar removed)
```

#### 2. Billing hero card
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Changes**: Replace current plan card with premium hero layout.

```
┌──────────────────────────────────────────────────┐
│  ⚡ Pro Plan                         $49/mo      │
│  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━                │
│                                                   │
│  ┌────────┐  ┌────────┐  ┌────────┐              │
│  │  8/10  │  │ 12/50  │  │  3/5   │              │
│  │ Seats  │  │ Rules  │  │ Integs │              │
│  └────────┘  └────────┘  └────────┘              │
│                                                   │
│  Next billing: Jun 1, 2026                        │
│  [Manage Plan]  [View Invoices]                   │
└──────────────────────────────────────────────────┘

- Gradient glow border (accent color, subtle)
- Usage meters inside hero card (not separate section)
- Plan comparison below hero: 4-column grid (current approach, keep)
- Invoice history list (if available from billing status)
```

#### 3. Notification channel matrix
**File**: `apps/web/src/components/settings/notifications-tab.tsx`
**Changes**: Enhance existing notification toggles into a channel matrix.

```
Current: list of notification types with single toggle each
New: matrix grid

            Email  Slack  In-App
PR Merged    [✓]   [✓]    [✓]
Rule Failed  [✓]   [✓]    [✓]
Deploy Block [✓]   [—]    [✓]
...

- Toggle switches in each cell
- "Test" button per channel with 10s cooldown each (matching existing email pattern)
  - Slack test: requires Slack integration connected (disabled with tooltip if not)
  - In-app test: always available
- Quiet hours section:
  - Start/end time pickers
  - Displays org timezone prominently: "Times are in America/New_York (UTC-5)"
  - If user's local timezone differs from org: warning hint "Your local time is UTC+0 — quiet hours are set in org timezone"
- Mandatory notifications marked with lock icon + tooltip explaining why (existing pattern)
- Responsive (mobile):
  - NOT horizontal scroll table — collapse to accordion layout
  - One notification type per row, tap to expand and see channel toggles
  - Each expanded row shows: Email [✓] | Slack [✓] | In-App [✓]
  - This avoids the poor UX of horizontal-scrolling data tables on small screens
```

#### 4. Organization tab refinements
**File**: `apps/web/src/components/settings/organization-tab.tsx`
**Changes**: Minor polish.

```
- Add "Default notification preferences for new members" section
- Show org-wide timezone more prominently with world map icon
- Add "Members" count with link to /team
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Profile completeness: calculates % correctly for various field states, ring animates
- Billing hero: renders plan name, price, usage meters, handles free/pro/team/business
- Notification matrix: toggles individual cells, quiet hours validation, mandatory locks
- Org tab: default preferences section renders

#### Integration Tests
- Billing tab: hero card renders with real billing status data
- Notification matrix: saving preferences calls API

### Success Criteria

#### Automated Verification
- [x] Build passes
- [x] Lint passes

#### Manual Verification
- [ ] Profile completeness ring shows correct %, disappears at 100%
- [ ] Billing hero card looks premium with gradient glow
- [ ] Usage meters animate on load
- [ ] Notification matrix toggles work per-channel
- [ ] Quiet hours can be set

---

## Phase 5: API Tab Rebuild + Danger Zone Enhancement

### Overview
Ground-up rebuild of the API tab (currently 10% complete) with key generation, webhooks management, and code snippets. Enhance Danger Zone with data export, ownership transfer, and type-to-confirm deletion.

### Implementation

#### 1. API key manager
**File**: `apps/web/src/components/settings/api-key-manager.tsx` (new)
**Changes**: Full API key CRUD interface.

```
Section: API Keys
  [Generate New Key] button

  Key table:
  ┌──────────┬────────────────┬─────────┬───────────┬─────────┬──────────┐
  │ Name     │ Key            │ Scope   │ Created   │ Expires │ Actions  │
  ├──────────┼────────────────┼─────────┼───────────┼─────────┼──────────┤
  │ CI/CD    │ sk_live_...abc │ write   │ May 1     │ 90 days │ ⟳ 🗑    │
  │ Read-only│ sk_live_...xyz │ read    │ Apr 15    │ Never   │ ⟳ 🗑    │
  └──────────┴────────────────┴─────────┴───────────┴─────────┴──────────┘

Generate modal — deliberate reveal ceremony:
  - Name input (required)
  - Scope select: read / write / admin
  - Expiry select: 30 days / 90 days / 1 year / Never
  - On generate: key shown in highlighted yellow-tinted box with monospace font
  - Explicit warning banner: "This key will only be shown once. Copy it now."
  - Copy button with "Copied!" confirmation
  - Modal cannot be closed until user clicks "I've copied this key" confirmation button
    (prevents accidental dismissal and lost keys)
  - "API documentation →" link to docs.tinyops.cc/docs/api

Actions:
  - Rotate: generates new key, invalidates old (confirmation modal: "The old key will stop working immediately")
  - Revoke: deletes key (confirmation modal with type-to-confirm key name)
  - Last used: timestamp if tracked, otherwise "Never used" (not empty)
  - Action buttons have aria-labels: "Rotate key CI/CD", "Revoke key Read-only"

UI patterns:
  - Key prefix visible (sk_live_...abc), full key masked
  - Empty state: "No API keys yet. Generate one to integrate TinyOps with your CI/CD pipeline." with [Generate] CTA
  - Mock data behavior: Generate modal works fully, toast on confirm: "API key management is coming soon. Your request has been noted."
```

#### 2. Webhook manager
**File**: `apps/web/src/components/settings/webhook-manager.tsx` (new)
**Changes**: Webhook endpoint management.

```
Section: Webhooks
  [Add Endpoint] button

  Endpoint list:
  - URL, events subscribed, delivery status (success/failing), last delivery
  - Expand to see recent delivery log (timestamp, event, status code, response time)

Add endpoint modal:
  - URL input
  - Event checklist (rule.failed, pr.merged, deploy.blocked, etc.)
  - Secret auto-generated, shown once

Empty state: "No webhooks configured. Add an endpoint to receive real-time events."
Mock data for now.
```

#### 3. Code snippets
**File**: `apps/web/src/components/settings/api-snippets.tsx` (new)
**Changes**: Quick-copy code examples.

```
Section: Quick Start

Tab bar: cURL | Node.js | Python

Each tab shows a code block with:
- API base URL
- Authentication header
- Example: list rules endpoint
- Copy button per snippet
- Syntax highlighting (existing CodeMirror in deps, or plain pre with classes)
```

#### 4. Rewrite API tab
**File**: `apps/web/src/components/settings/api-tab.tsx`
**Changes**: Full rewrite composing new components.

```
Layout:
  Webhook Base URL (existing, keep)
  API Keys section (ApiKeyManager)
  Webhooks section (WebhookManager)
  Quick Start section (ApiSnippets)
```

#### 5. Enhanced danger zone
**File**: `apps/web/src/components/settings/danger-tab.tsx`
**Changes**: Full rewrite.

```
Layout:
  Section 1 — Export Data (visually SEPARATE from danger zone — no red border):
  - Neutral card with accent border: "Download a copy of your data"
  - "Export will include: {N} rules, {N} execution logs, {N} team members, all settings"
  - [Export Data] button (mock: toast "Data export is coming soon")
  - This is a SAFETY NET, not a destructive action — keep it visually distinct and above the danger area

  --- visual separator ---

  Section 2 — Danger Zone header (red text):

  Section 2a — Transfer Ownership:
  - "Transfer this organization to another admin"
  - Select from admin members list (dropdown)
  - Confirmation step with current owner acknowledgement
  - Only visible to owner

  Section 2b — Delete Organization:
  - Red border card
  - Clear explanation: "This will permanently delete:"
    - All rules and execution history
    - All integrations and configurations
    - All team member access
    - "Your Stripe subscription will be cancelled automatically"
    - "Your personal account will NOT be deleted"
  - Type-to-confirm: org name input (not checkbox, not mailto)
  - [Delete Organization] button (disabled until name matches)
  - Uses ConfirmationModal with countdown
  - Mock behavior: toast "Organization deletion is coming soon"

  Section 2c — Delete Account:
  - Separate from org deletion
  - If user is org owner: warning banner "You must transfer ownership before deleting your account"
    with [Transfer Ownership ↑] button linking to section 2a
  - If not owner: type "delete my account" to confirm
  - Mock behavior: toast "Account deletion is coming soon"
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- ApiKeyManager: generates key (mock), displays table, rotate/revoke actions show confirmation
- WebhookManager: add endpoint form validation, event checklist toggles
- ApiSnippets: tab switching renders correct code, copy button works
- DangerTab: export button triggers download, transfer ownership shows admin list, type-to-confirm enables delete button only on exact match

#### Integration Tests
- API tab: all three sections render, generate key flow works end-to-end
- Danger tab: type-to-confirm blocks submission until match, transfer flow completes

### Success Criteria

#### Automated Verification
- [x] Build passes
- [x] Lint passes

#### Manual Verification
- [ ] API key generation modal shows key once, masks after close
- [ ] Key table displays with correct columns
- [ ] Webhook endpoint can be added with event selection
- [ ] Code snippets copy correctly (cURL, Node, Python)
- [ ] Data export button works (mock download)
- [ ] Ownership transfer shows admin members
- [ ] Type-to-confirm deletion requires exact org name match
- [ ] No more mailto: link for deletion

---

## Phase 6: Settings Search Scope + Micro-Interactions

### Overview
Extend the existing command palette (`Cmd+K`) with a settings search scope instead of adding a separate spotlight. Polish micro-interactions using **framer-motion only** (no GSAP for effects that framer-motion already handles). Add save button lifecycle and cursor-following glow.

### Implementation

#### 1. Extend existing command palette with settings scope
**File**: `apps/web/src/hooks/use-command-palette.ts` (modify existing)
**File**: `apps/web/src/components/command-palette.tsx` (modify existing)
**Changes**: Add a "Settings" scope to the existing `Cmd+K` command palette.

```
The app already has a custom command palette (Cmd+K via use-command-palette.ts + command-palette.tsx).
Instead of adding a separate `/`-key spotlight (which would confuse users with two search
interfaces), we extend the existing palette:

New "Settings" scope group in the palette:
- Settings fields with current values: "Display Name: Emmanuel", "Timezone: UTC"
- Settings tabs: "Profile", "Billing", "Notifications", etc.
- Integration names: "GitHub", "Slack", etc.
- Actions: "Generate API Key", "Invite Team Member", "Export Data"

Result format:
  [Settings icon] Setting Name — current value — Tab: Profile
  Click: navigates to settings page with correct tab and scrolls to field

Data availability:
- Settings search items are defined as a STATIC registry (not lazy-loaded from each tab)
- Registry maps setting names to: { tab, fieldId, icon, getCurrentValue? }
- getCurrentValue is an optional async function that fetches fresh data only when the palette opens
- This avoids the problem of needing to pre-fetch all tab data

Shortcut:
- Cmd+K opens palette (existing)
- Type "settings:" or "@settings" to filter to settings scope
- "/settings" hint shown in settings page header: "⌘K to search settings"

Accessibility:
- role="combobox" with aria-expanded, aria-activedescendant (existing cmdk handles this)
- Keyboard navigation: arrow keys, enter to select (existing)
```

#### 2. Enhanced framer-motion presets (NOT new GSAP hooks)
**File**: `apps/web/src/components/ui/motion.tsx` (modify existing)
**Changes**: Extend existing presets instead of adding parallel GSAP animation system.

```
The codebase already has a `dashboard` preset doing blur-in (blur: 3px→0, opacity: 0→1).
Instead of creating new GSAP hooks (use-gsap-entrance.ts, use-gsap-stagger.ts), extend
the existing framer-motion system:

New/enhanced presets:
  - dashboardBlur: { from: { filter: 'blur(8px)', opacity: 0 }, to: { filter: 'blur(0px)', opacity: 1 }, duration: 0.6 }
    (stronger blur than current dashboard preset's 3px)
  - cardStagger: { stagger: { each: 0.05 }, from: { opacity: 0, y: 12 } }

Why NOT GSAP:
  - framer-motion is the primary animation library (used everywhere)
  - GSAP is in deps but unused — adding GSAP hooks creates a dual animation system
  - framer-motion's `staggerChildren` + `filter` handles all needed effects
  - Keep one animation system for consistency and maintainability
  - GSAP reserved for SVG-specific animations (dependency map drawSVG in Phase 7)
```

#### 3. Save button lifecycle
**File**: `apps/web/src/components/ui/save-button.tsx` (new)
**Changes**: Reusable save button with state animations (framer-motion, not GSAP).

```
States:
  idle: "Save Changes" (default)
  dirty: accent border glow (CSS box-shadow transition, not GSAP)
  saving: spinner + "Saving..."
  saved: checkmark + "Saved" + green tint, fades back to idle after 2s
  error: red flash + "Failed" + retry

Props: status, onSave, disabled, label
Uses: framer-motion for state transitions (AnimatePresence for icon swap)
```

#### 4. Card hover glow effect
**File**: `apps/web/src/hooks/use-cursor-glow.ts` (new)
**Changes**: Cursor-following glow effect for premium cards.

```ts
// Tracks mouse position relative to card
// Sets CSS custom property --glow-x, --glow-y on the element
// Cards use: background: radial-gradient(circle at var(--glow-x) var(--glow-y), accent/5%, transparent)
// 100ms transition delay to prevent flickering on fast mouse movements
// Respects useReducedMotion (disables tracking)
```

#### 5. Apply enhanced animations to all pages
**Files**: Apply enhanced framer-motion presets to:
- `apps/web/src/app/(dashboard)/integrations/page.tsx` — dashboardBlur + cardStagger
- `apps/web/src/app/(dashboard)/team/page.tsx` — dashboardBlur + bento stagger
- `apps/web/src/app/(dashboard)/settings/page.tsx` — dashboardBlur on tab content
- Settings tab icons: subtle scale animation (1.05x) on active state for premium feel

Replace inline save buttons in ProfileTab, OrganizationTab with SaveButton component.

### Tests (write alongside implementation — TDD)

#### Unit Tests
- Command palette settings scope: search filters to settings results, selecting navigates to correct tab
- SaveButton: renders correct state for each status, glow activates on dirty
- use-cursor-glow: sets CSS custom properties on mouse move

#### Integration Tests
- Command palette: Cmd+K opens, typing "timezone" shows settings result, selecting navigates

### Success Criteria

#### Automated Verification
- [x] Build passes
- [x] Lint passes
- [x] No new dependencies added (extends existing custom command palette)

#### Manual Verification
- [ ] Cmd+K opens palette, typing "timezone" shows the timezone setting
- [ ] Selecting a settings result navigates to the correct tab
- [ ] Enhanced blur-in animation plays on page navigation
- [ ] Card grids stagger animate on load
- [ ] Save button glows when dirty, shows spinner while saving
- [ ] Card hover shows cursor-following glow
- [ ] All animations respect `prefers-reduced-motion`

---

## Phase 7: Mobile Responsive + Accessibility + Integration Dependency Map

### Overview
Final polish phase: mobile responsiveness across all three pages, WCAG 2.1 AA accessibility audit pass, and the integration dependency map visualization.

### Implementation

#### 1. Mobile settings layout
**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`
**Changes**: Responsive tab navigation.

```
Desktop: vertical sidebar tabs (current)
Mobile (<768px):
  - Horizontal scrollable tab bar at top
  - Tabs scroll with snap points
  - Active tab centered with scroll-into-view
  - Tab content full-width below
  - Settings spotlight: bottom sheet instead of centered modal
```

#### 2. Mobile integrations layout
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Single-column responsive.

```
Desktop: 3-column grid (current lg:grid-cols-3)
Tablet: 2-column (md:grid-cols-2)
Mobile: single column, cards full-width
Connection wizard: bottom sheet on mobile
```

#### 3. Mobile team layout
**File**: `apps/web/src/app/(dashboard)/team/page.tsx`
**Changes**: Responsive member list.

```
- Bento overview: stacks to single column on mobile
- Member rows: hide email, show in tooltip on tap
- Swipe-for-actions on member rows (framer-motion drag):
  - Swipe left reveals: Change Role, Remove
  - Destructive swipe (Remove) shows 3-second undo toast to prevent accidental removal
  - Swipe threshold: 80px before action triggers
- Invite modal: bottom sheet on mobile
  - Swipe-to-dismiss gesture (drag down to close)
  - Snap points: 60% screen height (default) → full screen (drag up) → dismissed (drag down)
- Permissions matrix: horizontal scroll with sticky first column
```

#### 4. Accessibility audit pass
**Files**: All new/modified components
**Changes**: WCAG 2.1 AA compliance.

```
Checklist:
- [ ] All interactive elements have visible focus rings
- [ ] Color never sole indicator (paired with icons/text)
- [ ] Role badges use aria-label with full role name
- [ ] Integration status uses aria-live regions
- [ ] Integration health sparklines have aria-label describing trend: "GitHub health: stable over 7 days"
- [ ] Tab navigation via keyboard (arrow keys within tab bar)
- [ ] All modals trap focus and return focus on close
- [ ] Minimum 4.5:1 contrast ratio on all text
- [ ] prefers-reduced-motion: all framer-motion/GSAP animations disabled or opacity-only
- [ ] Tables have proper role, headers, aria-labels
- [ ] Form inputs have associated labels (htmlFor)
- [ ] Error messages use role="alert"
- [ ] Command palette settings scope: role="combobox" with aria-expanded, aria-activedescendant
- [ ] Bento overview cards have role="status" or aria-live="polite" for dynamic count updates
- [ ] API key table action buttons have descriptive aria-labels: "Rotate key CI/CD", "Revoke key Read-only"
- [ ] Bottom sheet modals: announced via aria-modal, swipe gestures have keyboard alternatives
```

#### 5. Integration dependency map
**File**: `apps/web/src/components/integrations/dependency-map.tsx` (new)
**Changes**: SVG visualization showing integration connections.

```
Layout:
  Central node: integration (e.g., GitHub)
  Connected nodes: rules, schedules, notifications that depend on it

  Lines drawn with GSAP drawSVG-style animation (stroke-dashoffset)
  — This is the ONE place GSAP is used (SVG stroke animation is its strength, not framer-motion's)
  Nodes: clickable, navigate to the related rule/schedule
  Impact statement: "Disconnecting GitHub affects 12 rules and 3 schedules"

Implementation:
  - SVG viewBox with responsive sizing
  - Nodes positioned in radial layout
  - Lines animated on mount (GSAP gsap.from with strokeDashoffset)
  - Hover: highlight connected paths
  - Click: navigate to rule/schedule
  - Placed on integration detail/health view
  - Render only when visible (IntersectionObserver)

Mock data shape:
  interface DependencyNode {
    id: string;
    type: 'rule' | 'schedule' | 'notification';
    name: string;
    href: string; // link to navigate to
    status: 'active' | 'disabled' | 'failing';
  }
  // Mock: 3 rules, 1 schedule, 1 notification per connected integration
  // Data would come from a future apiClient.getIntegrationDependencies(providerId) endpoint

Empty state (no dependencies):
  - Text fallback: "No rules or schedules depend on this integration yet."
  - CTA: "Create your first rule →" linking to /rules
  - No empty SVG rendered

Error boundary:
  - SectionErrorBoundary wrapping the SVG — fallback to text list:
    "Depends on: Rule A, Rule B, Schedule C" (plain text, no visualization)
```

#### 6. Breadcrumbs component (deep pages only)
**File**: `apps/web/src/components/ui/breadcrumbs.tsx` (new)
**Changes**: Breadcrumbs for DEEP navigation only, not top-level pages.

```
The sidebar already provides navigation context for top-level pages (Settings, Integrations, Team).
Breadcrumbs would be redundant clutter on those pages.

Use breadcrumbs ONLY on deep/nested views where the sidebar doesn't show the full path:
  Integrations > GitHub > Health
  (when viewing integration detail/health panel)

NOT used on:
  Settings > Billing (sidebar shows this context)
  Team > Permissions (this is a section within the team page)

- Clickable parent links
- Current page non-clickable, muted text
- Responsive: truncate middle segments on mobile
```

### Tests (write alongside implementation — TDD)

#### Unit Tests
- DependencyMap: renders nodes for connected rules/schedules, click navigates, GSAP animates
- Breadcrumbs: generates correct segments from pathname, truncates on mobile
- Mobile tab bar: horizontal scroll, snap points, active tab visible

#### Integration Tests
- Accessibility: automated axe-core or similar audit on key pages
- Mobile viewport: integration cards stack to single column, team list is usable

### Success Criteria

#### Automated Verification
- [x] Build passes
- [x] Lint passes
- [ ] No accessibility violations (axe-core, if configured)

#### Manual Verification
- [ ] Mobile (375px viewport): settings tabs scroll horizontally, content readable
- [ ] Mobile: integration cards stack to single column
- [ ] Mobile: team member list usable, email visible on tap
- [ ] Mobile: modals render as bottom sheets
- [ ] Keyboard: Tab through all interactive elements on each page
- [ ] Screen reader: integration status announced via aria-live
- [ ] Dependency map: SVG draws on load, nodes clickable
- [ ] Breadcrumbs: render on settings/integrations/team pages
- [ ] prefers-reduced-motion: no GSAP/blur animations, opacity-only fallback

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

## Performance Considerations

- **GSAP**: only used for SVG dependency map (Phase 7). Import only `gsap/core` — no ScrollTrigger/DrawSVG plugin bundle.
- **framer-motion**: primary animation library. All page transitions, stagger, hover effects use framer-motion presets.
- **Command palette**: existing custom implementation extended with settings scope. No new dependencies added.
- **recharts sparklines**: already in dependencies. Use mini `<Sparkline>` variant, not full chart components.
- **Settings page decomposition**: extracted tab components enable code-splitting per tab via `React.lazy` + `Suspense` if needed later.
- **Image loading**: integration logos loaded from static assets, not external URLs.
- **Dependency map SVG**: render only when visible (IntersectionObserver). Graceful degradation to text list on error.
- **Animation frequency**: enhanced blur-in (dashboardBlur) is subtle enough for every navigation. No first-visit-only gating needed — duration is 0.6s and respects reduced motion.

## Migration Notes

- **No database migrations** in this PR. All new UI features use mock data where backend APIs don't exist yet.
- **API tab**: mock key generation/webhooks. Backend endpoints for API key CRUD will come in a follow-up PR. Mock actions show "coming soon" toast.
- **Danger zone**: export/transfer/delete actions are UI-only mocks. Backend endpoints in follow-up. Stripe subscription cancellation handled server-side when backend is ready.
- **Team route**: sidebar link changes from `/settings?tab=team` to `/team`. Old URL auto-redirects via `router.replace('/team')` — no dead-end notice.
- **Settings URL sync**: existing bookmarks to `/settings` continue to work (defaults to profile tab).
- **Command palette**: existing custom `Cmd+K` palette extended with settings scope — no separate `/` key interface, no new dependencies.

## References

- UX Review: `.context/ux-review-settings.md`
- Consumer Review: `.context/consumer-review-settings.md`
- Settings page: `apps/web/src/app/(dashboard)/settings/page.tsx`
- Integrations page: `apps/web/src/app/(dashboard)/integrations/page.tsx`
- Sidebar: `apps/web/src/components/dashboard/sidebar.tsx`
- Motion utilities: `apps/web/src/components/ui/motion.tsx`
- Permissions: `packages/shared/src/constants/permissions.ts`
- API client: `apps/web/src/lib/api-client.ts`
- Prior redesign (Tools section): `docs/projects/dashboard-tools-redesign/`
