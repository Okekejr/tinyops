## AI Context Summary

- **Purpose**: Add missing documentation pages (team roles, pricing) and fix broken in-app links, error messages, and data inconsistencies surfaced by business, UX, and consumer reviews
- **Use When**: Implementing issue #195 — team roles docs, billing/pricing docs, and all related app fixes
- **Key Components**: Nextra docs site (`apps/docs/`), permissions matrix (`permissions-matrix.tsx`), invite modal (`invite-modal.tsx`), RolesGuard (`roles.guard.ts`), marketing pricing page, billing tab (link + Seats bug), approvals docs, audit-log docs, docs index page
- **Critical Dependencies**: `@tinyops/shared` permissions constants, `PLAN_LIMITS`, existing Nextra MDX patterns
- **Common Patterns**: Nextra MDX with frontmatter + `Callout`/`Steps`/`Tabs` components, markdown tables, `_meta.ts` sidebar config
- **Related Files**: `packages/shared/src/constants/permissions.ts`, `packages/shared/src/constants/limits.ts`, `apps/docs/src/content/features/approvals.mdx` (format reference)

# Issue #195: Add Missing Documentation Pages + App Fixes

## Skills To Be Used

- **manage-tests**: Phase 5 (RolesGuard error message improvements require updating existing guard tests)

## Overview

Issue #195 reported broken documentation links from Settings pages. Three parallel reviews (Business, UX, Consumer) expanded the scope to include not just the docs pages but all surrounding app issues that prevent users from understanding roles and pricing. This plan incorporates every finding. Nothing is deferred.

## Current State Analysis

### Docs Site
- Framework: Nextra 4.5.1 + Next.js 16 at `apps/docs/`
- 6 existing sections: Introduction, Getting Started, Integrations, Features, Rule Reference, API Reference
- No `team/` or `billing/` section exists
- Content pattern: YAML frontmatter, Nextra component imports, markdown tables, `Related` cross-links

### Broken Links
- `permissions-matrix.tsx:87` — "Learn about roles" points to `docs.tinyops.cc/getting-started/quickstart` (wrong page entirely)
- `billing-tab.tsx:161` — "Plans and pricing" points to `tinyops.cc/pricing` (acceptable but pricing data is wrong there)

### Data Inconsistencies
- Marketing pricing page (`apps/web/src/app/(marketing)/pricing/page.tsx:40`) shows Pro plan = "1" team member
- Code reality (`packages/shared/src/constants/limits.ts:2`) shows Pro = `maxTeamMembers: 3`
- This misinforms users evaluating whether to upgrade

### Incomplete Role Descriptions in Invite Modal
- Admin description: "Create, edit, delete rules. Approve changes. Manage team members." — omits: cannot manage billing
- Member description: "View all rules. Create own rules. Request approvals." — omits: can view audit log, cannot export it

### Billing Tab "Seats" Bug
- `billing-tab.tsx:141` displays a "Seats" usage meter but reads from `usage.integrations` data, not team member data
- Users see their integration count labeled as "Seats", creating confusion about team member limits

### Generic Error Messages
- `RolesGuard` (`roles.guard.ts:32`): "Insufficient permissions for this action" — doesn't tell user which role is required
- `organizations.controller.ts:136` also throws the identical generic "Insufficient permissions for this action" message — a separate hardcoded check outside the guard
- Team service errors are specific and good: "Cannot change the owner role directly", "Only the owner can assign admin role", "Cannot remove the last admin"

### Key Discoveries:
- `ROLE_PERMISSIONS` at `packages/shared/src/constants/permissions.ts` defines 11 permissions across 3 roles — the docs matrix must mirror this exactly
- `PERMISSION_LABELS` at `permissions-matrix.tsx:8-20` defines the human-readable labels — docs must use these same labels
- Team service at `apps/api/src/modules/team/team.service.ts` has 8 distinct user-facing error messages: 6 FORBIDDEN guardrails, 1 PLAN_LIMIT_EXCEEDED, and 1 email mismatch
- Invitation tokens expire in 7 days (team service invitation logic)
- Ownership transfer is restricted to `@Roles('owner')` at `team.controller.ts:170`
- Free plan allows only 1 team member — users on Free who see the permissions matrix cannot actually use team features

## What We're NOT Doing

- Redesigning the docs site framework or theme
- Adding interactive permission toggling (future enhancement)
- Building a separate billing management docs section beyond pricing comparison
- Changing the role system itself (owner/admin/member stays as-is)
- Adding in-app role tooltips on hover (noted as future enhancement from UX review)
- Adding in-app upgrade gating UI for free-plan users on the team page (tracked as a separate follow-up — free-plan users currently discover team limits only after the invite form fails; the docs callout partially mitigates but an in-app disabled state + upgrade prompt is needed)
- Adding a "Learn about roles" link inside the invite modal (future enhancement — the permissions-matrix link covers this path)
- Adding annual pricing to `PLAN_PRICING` constant (tech debt — annual prices are currently hardcoded only in the marketing pricing page)
- Fixing the `organizations.controller.ts:136` hardcoded generic error message (separate from the RolesGuard fix; different mechanism, tracked for follow-up)

## Implementation Approach

6 phases, ordered by dependency chain: docs infrastructure first, then content pages, then app fixes that reference the new pages.

---

## Phase 1: Docs Infrastructure — Add Team and Billing Sections

### Overview
Create the directory structure and navigation config for two new docs sections. This must land first because all subsequent content depends on it.

### Implementation:

#### 1. Root navigation config
**File**: `apps/docs/src/content/_meta.ts`
**Changes**: Add `team` and `billing` entries AFTER the reference sections. This follows the Stripe/Vercel/Clerk convention: product docs first (Features, Rule Reference, API), then administrative/account docs (Team, Billing). Mixing them in the middle would break the developer mental model.

```ts
export default {
  index: 'Introduction',
  'getting-started': 'Getting Started',
  integrations: 'Integrations',
  features: 'Features',
  'rule-reference': 'Rule Reference',
  api: 'API Reference',
  '---': { type: 'separator' },
  team: 'Team',
  billing: 'Billing',
};
```

The separator visually distinguishes the "product reference" sections from the "account management" sections in the sidebar. Nextra supports `type: 'separator'` entries in `_meta.ts`.

#### 2. Team section meta
**File**: `apps/docs/src/content/team/_meta.ts` (new file)

```ts
export default {
  roles: 'Roles & Permissions',
};
```

#### 3. Billing section meta
**File**: `apps/docs/src/content/billing/_meta.ts` (new file)

```ts
export default {
  pricing: 'Plans & Pricing',
};
```

### Tests: None needed — this is static config. Verified by docs site building successfully.

### Success Criteria:

#### Automated Verification:
- [ ] `apps/docs/src/content/team/_meta.ts` exists
- [ ] `apps/docs/src/content/billing/_meta.ts` exists
- [ ] `apps/docs/src/content/_meta.ts` includes `team` and `billing` entries

#### Manual Verification:
- [ ] Docs site sidebar shows "Team" and "Billing" sections (will show after Phase 2 content is added)

---

## Phase 2: Team Roles Documentation Page

### Overview
Create the comprehensive team roles documentation page incorporating all review findings: role overview, permissions matrix, changing roles flow, ownership transfer, guardrails, invitation flow, error messages, and cross-links.

### Implementation:

#### 1. Team Roles MDX Page
**File**: `apps/docs/src/content/team/roles.mdx` (new file)

**Structure** (following the pattern from `features/approvals.mdx`):

```mdx
---
title: Roles & Permissions
description: Understand team roles, what each role can do, and how to manage access
---

import { Callout, Steps } from 'nextra/components'

# Roles & Permissions

TinyOps uses three roles to control what team members can do within your organization: **Owner**, **Admin**, and **Member**. Roles are assigned when inviting members and can be changed at any time by the owner.

**On this page:** [Permissions](#permissions-matrix) | [Inviting Members](#inviting-team-members) | [Changing Roles](#changing-roles) | [Error Messages](#common-error-messages)

<Callout type="info">
The Free plan supports 1 team member (the owner). Upgrade to Pro (up to 3 members) or Team (unlimited) to invite others. See [Plans & Pricing](/billing/pricing) for details.
</Callout>

## Role Overview

| Role | Description |
| --- | --- |
| **Owner** | Full control over the organization, including billing, team management, and all rules. Every organization has exactly one owner. |
| **Admin** | Can manage the team, create and edit all rules, approve requests, and export audit logs. Cannot manage billing or transfer ownership. |
| **Member** | Can create their own rules and view the audit log. Cannot edit other members' rules, manage the team, or approve requests. |

## Permissions Matrix

In the tables below, **Yes** means the role has the permission and **No** means it does not.

### Rule Permissions

| Permission | Owner | Admin | Member |
| --- | :---: | :---: | :---: |
| Create rules | Yes | Yes | Yes |
| Edit own rules | Yes | Yes | Yes |
| Edit all rules | Yes | Yes | No |
| Delete rules | Yes | Yes | No |
| Toggle rules | Yes | Yes | No |

### Team Permissions

| Permission | Owner | Admin | Member |
| --- | :---: | :---: | :---: |
| Manage team members | Yes | Yes | No |
| Approve requests | Yes | Yes | No |

### Organization Permissions

| Permission | Owner | Admin | Member |
| --- | :---: | :---: | :---: |
| Manage organization | Yes | Yes | No |
| View audit log | Yes | Yes | Yes |
| Export audit log | Yes | Yes | No |
| Manage billing | Yes | No | No |

<Callout type="warning">
Only the owner can manage billing. Admins have all other permissions but cannot access billing settings or transfer ownership.
</Callout>

## Changing Roles

Owners can change any member's role. Admins can demote other admins to member but cannot promote members to admin. Only the owner can assign the admin role.

<Steps>
### Navigate to team settings

Go to **Settings → Team** to see your organization's member list.

### Open member options

Click the three-dot menu next to the member whose role you want to change.

### Select new role

Choose **Change Role** and select the new role from the dropdown.

### Confirm the change

The role updates immediately. The member's permissions change on their next action.
</Steps>

<Callout type="warning">
Only the owner can assign the admin role. If you need to promote a member to admin, ask your organization owner.
</Callout>

## Transferring Ownership

Ownership transfer is an irreversible action. The current owner becomes an admin, and the selected member becomes the new owner. You can only transfer ownership to a member who already has the admin role.

<Steps>
### Open the member menu

In **Settings → Team**, click the three-dot menu next to the member you want to make owner. The member must currently be an admin.

### Select Transfer Ownership

Click **Transfer Ownership** from the menu.

### Confirm the transfer

A confirmation dialog will appear. Once confirmed, you will become an admin and the selected member becomes the owner. This cannot be undone without the new owner's cooperation.
</Steps>

<Callout type="warning">
Ownership transfer is permanent. You will lose the ability to manage billing and transfer ownership. Make sure you intend to hand over full control before confirming.
</Callout>

## Inviting Team Members

Owners and admins can invite new members to the organization.

<Steps>
### Click Invite Member

On the **Settings → Team** page, click the **Invite Member** button.

### Enter email and select role

Enter the invitee's email address and choose their role (Admin or Member).

### Invitation sent

The invitee receives an email with a link to join your organization. The invitation expires after 7 days. You can resend a pending invitation from the team settings page if the invitee has not received it.

### Invitee accepts

When the invitee clicks the link, they are added to the organization with the assigned role. If they don't have a TinyOps account, they'll create one during the acceptance flow. The invitee must sign in with the same email address the invitation was sent to.
</Steps>

<Callout type="info">
Pending invitations count toward your team member limit. If you're on the Pro plan (3 members max), a pending invite occupies one of those seats.
</Callout>

<Callout type="info">
If your invitation link has expired, ask the person who invited you to resend the invitation from **Settings → Team**.
</Callout>

## Guardrails

TinyOps enforces several safety rules to prevent accidental lockouts:

| Rule | What happens |
| --- | --- |
| Cannot remove yourself | You must ask another admin or the owner to remove your account. |
| Cannot remove the owner | The owner can only be replaced via ownership transfer. |
| Cannot remove the last admin | Promote another member to admin first, then remove the original admin. |
| Cannot change the owner's role directly | Use the Transfer Ownership flow instead. |
| Only the owner can promote to admin | Admins cannot promote other members to admin. |
| Can only transfer ownership to an admin | Promote the member to admin first, then transfer ownership. |
| Self-approval prevented | You cannot approve your own approval request. A different admin or owner must approve it. |

## Common Error Messages

If you encounter a permission error, here is what it means and what to do.

### "This action requires the owner (or admin) role"

Your current role does not have the required permission. Check the permissions matrix above. Ask an admin or owner to perform the action, or request a role change.

### "Cannot change the owner role directly. Use transfer ownership instead."

You tried to change the owner's role via the role dropdown. Use the [Transfer Ownership](#transferring-ownership) flow instead.

### "Only the owner can assign admin role"

You are an admin trying to promote a member to admin. Ask the organization owner to make this change.

### "Can only transfer ownership to an admin"

You tried to transfer ownership to a member who does not have the admin role. Promote the member to admin first, then retry the transfer.

### "Cannot remove yourself"

You tried to remove your own membership. Ask another admin or the owner to remove you.

### "Cannot remove the last admin. Promote another member first."

Removing this admin would leave the organization without an admin. Promote another member to admin, then retry the removal.

### "Cannot remove the owner"

You tried to remove the organization owner. Ownership must be transferred first. The owner role cannot be removed.

### "Your plan allows N team members. Upgrade to invite more."

Your organization has reached its team member limit for the current plan. Remove a member or pending invitation, or upgrade your plan. See [Plans & Pricing](/billing/pricing) for limits per plan.

### "This invitation was sent to (email). Please sign in with that email to accept."

You are signed in with a different email address than the invitation was sent to. Sign out and sign back in with the correct email, or ask the inviter to send a new invitation to your current email.

### "This person is already a member"

You tried to invite someone who is already on the team. Check the member list in **Settings → Team**.

### "An invitation has already been sent to this email"

A pending invitation already exists for this email. You can resend the existing invitation from the team settings page.

### "This invitation has already been used"

The invitation was already accepted. If you need access, contact your team admin to verify your membership or send a new invitation.

### "This invitation has expired"

The invitation link is older than 7 days and is no longer valid. Ask the person who invited you to resend the invitation from **Settings → Team**.

## Related

- [Approvals](/features/approvals) - approval requests require admin or owner role
- [Audit Log](/features/audit-log) - all role changes and team actions are logged
- [Policies](/features/policies) - policy management requires admin or owner role
- [Plans & Pricing](/billing/pricing) - team member limits per plan
```

### Tests: None — this is static MDX content.

### Success Criteria:

#### Automated Verification:
- [ ] `apps/docs/src/content/team/roles.mdx` exists and has valid frontmatter
- [ ] Permission labels in the MDX match `PERMISSION_LABELS` in `permissions-matrix.tsx:8-20` exactly
- [ ] Permissions tables use "Yes"/"No" text (not unicode symbols) for screen reader accessibility
- [ ] Permissions are split into 3 sub-tables with H3 headings (Rule, Team, Organization)
- [ ] Error messages section uses H3 headings per error (not a 3-column table) for mobile readability
- [ ] All 13 error messages from team service are documented (6 FORBIDDEN guardrails + plan limit + email mismatch + 2 CONFLICT + 2 invitation status + RolesGuard)
- [ ] 7 guardrails are listed (including "Can only transfer ownership to an admin")

#### Manual Verification:
- [ ] Page renders at `docs.tinyops.cc/team/roles` with correct sidebar placement (after API Reference, in Team section)
- [ ] Quick-nav links at top of page resolve to correct anchors
- [ ] Permissions tables are scannable — Yes/No text aligns in columns
- [ ] All internal links resolve (e.g., `/features/approvals`, `/billing/pricing`)
- [ ] Steps components render numbered flows correctly
- [ ] Callouts render with correct type (info/warning)
- [ ] Nextra auto-generates right-sidebar Table of Contents from H2 headings

---

## Phase 3: Billing & Pricing Documentation Page

### Overview
Create the pricing documentation page with plan comparison, limits, downgrade consequences, and upgrade/downgrade flow. Data must match `PLAN_LIMITS` exactly.

### Implementation:

#### 1. Billing Pricing MDX Page
**File**: `apps/docs/src/content/billing/pricing.mdx` (new file)

```mdx
---
title: Plans & Pricing
description: Compare plans, understand limits, and manage your subscription
---

import { Callout, Steps } from 'nextra/components'

# Plans & Pricing

TinyOps offers four plans to match your team's needs. All plans include the visual rule builder, YAML editor, and all integrations.

## Check Your Current Plan

Your current plan and usage are shown at **Settings → Billing** in the dashboard. Usage meters for rules, executions, and integrations are visible on the billing page. If you are hitting a limit, check the [plan comparison](#plan-comparison) below to see what the next tier offers.

## Plan Comparison

<div style={{overflowX: 'auto'}}>

| Feature | Free | Pro ($19/mo) | Team ($49/mo) | Business ($99/mo) |
| --- | :---: | :---: | :---: | :---: |
| **Rules** | | | | |
| Maximum rules | 5 | 50 | Unlimited | Unlimited |
| Visual rule builder | Yes | Yes | Yes | Yes |
| YAML editor | Yes | Yes | Yes | Yes |
| Rule templates | Yes | Yes | Yes | Yes |
| **Executions** | | | | |
| Executions per day | 100 | 5,000 | 25,000 | Unlimited |
| Execution log retention | 30 days | 90 days | 90 days | 90 days |
| Minimum poll interval | 15 min | 5 min | 1 min | 1 min |
| **Integrations** | | | | |
| Connected integrations | 2 | 10 | Unlimited | Unlimited |
| **Team** | | | | |
| Team members | 1 | 3 | Unlimited | Unlimited |
| **Policies** | | | | |
| Protected repos | 1 | 10 | Unlimited | Unlimited |
| Max policies | 2 | 20 | Unlimited | Unlimited |
| **Support** | | | | |
| Community support | Yes | Yes | Yes | Yes |
| Priority support | No | Yes | Yes | Yes |
| Dedicated support | No | No | No | Yes |
| SLA guarantee | No | No | No | Yes |

</div>

<Callout type="info">
Annual billing is available for Pro, Team, and Business plans. Annual plans save the equivalent of two months per year.
</Callout>

## Plan Limits in Detail

### Execution Limits

Execution counts reset daily at midnight UTC. If you hit your daily limit, scheduled rules and webhook-triggered rules will be queued until the next day. Manual executions from the dashboard are also subject to the limit.

### Team Member Limits

Your team member count includes both active members and pending invitations. For example, if you're on the Pro plan (3 members max) with 2 active members and 1 pending invite, you cannot send another invitation until the pending invite is accepted or expires.

### What "Unlimited" Means

On Team and Business plans, limits marked as "Unlimited" have no enforced cap. TinyOps reserves the right to contact organizations with exceptionally high usage to discuss dedicated infrastructure, but there are no automatic throttles or blocks.

## Upgrading Your Plan

<Steps>
### Go to billing settings

Navigate to **Settings → Billing** in the dashboard.

### Click Upgrade or Manage Billing

If you're on the Free plan, click **Upgrade to Pro**. If you're on a paid plan, click **Manage Billing** to open the Stripe customer portal.

### Select your new plan

In the Stripe portal, choose your desired plan and billing interval (monthly or annual).

### Payment processed

Your new plan takes effect immediately. Upgraded limits apply right away. Stripe prorates the charge for the remainder of your current billing period.
</Steps>

## Downgrading Your Plan

<Steps>
### Open the Stripe portal

Navigate to **Settings → Billing** and click **Manage Billing**.

### Select a lower plan

Choose the plan you want to downgrade to.

### Review what changes

Downgrade takes effect at the end of your current billing period. Your current plan remains active until then.
</Steps>

## Downgrade Impact

<Callout type="warning">
If your organization exceeds the new plan's limits after downgrade, excess resources become read-only. For example, if you downgrade from Team (unlimited members) to Pro (3 members), members beyond the limit will have read-only access until the team size is reduced.
</Callout>

| Resource | Behavior when over limit |
| --- | --- |
| Team members | Members beyond the limit get read-only access. Remove members or upgrade to restore full access. |
| Rules | Existing rules are preserved but cannot be edited or created until you are under the limit. |
| Integrations | Existing integrations remain connected but new ones cannot be added. |
| Policies | Existing policies remain active but new ones cannot be created. |

## Payment and Billing

- All payments are processed securely through **Stripe**
- Payment methods, invoices, and billing history are managed in the **Stripe customer portal** (accessible via Settings → Billing → Manage Billing)
- Failed payments enter a grace period. See your billing settings for current payment status
- Only the **owner** role can access billing settings. See [Roles & Permissions](/team/roles) for details

## Related

- [Roles & Permissions](/team/roles) - team member limits and billing access by role
- [Dashboard & Analytics](/features/dashboard-analytics) - usage metrics visible on the dashboard
```

### Tests: None — static MDX content.

### Success Criteria:

#### Automated Verification:
- [ ] `apps/docs/src/content/billing/pricing.mdx` exists with valid frontmatter
- [ ] All plan limits in the MDX match `PLAN_LIMITS` in `packages/shared/src/constants/limits.ts` exactly
- [ ] Plan comparison table uses "Yes"/"No" text (not unicode symbols)
- [ ] Table is wrapped in `<div style={{overflowX: 'auto'}}>` for mobile horizontal scrolling
- [ ] "Check Your Current Plan" section appears before the comparison table
- [ ] "Downgrade Impact" is an H2 section (not nested H3 under Downgrading)
- [ ] Execution log retention row is included (30/90/90/90 days)

#### Manual Verification:
- [ ] Page renders at `docs.tinyops.cc/billing/pricing`
- [ ] Plan comparison table is scannable on desktop
- [ ] Table is horizontally scrollable on mobile (375px) viewport — verify no text truncation
- [ ] Internal links resolve (`/team/roles`, `/features/dashboard-analytics`)
- [ ] "Downgrade Impact" appears in the right-sidebar Table of Contents

---

## Phase 4: Fix Broken Links, Cross-References, and Discoverability

### Overview
Fix the broken "Learn about roles" link, add a docs link from the billing tab, add cross-references between docs pages, and add Team/Billing cards to the docs home page for discoverability.

### Implementation:

#### 1. Fix "Learn about roles" link
**File**: `apps/web/src/components/team/permissions-matrix.tsx`
**Line**: 87
**Change**: Update href from quickstart to team roles docs

Old:
```tsx
href="https://docs.tinyops.cc/getting-started/quickstart"
```

New:
```tsx
href="https://docs.tinyops.cc/team/roles"
```

#### 2. Add docs link to billing tab
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Line**: 161
**Change**: Update the "Plans and pricing" link to point to the more detailed docs page instead of the marketing page

Old:
```tsx
href="https://tinyops.cc/pricing"
```

New:
```tsx
href="https://docs.tinyops.cc/billing/pricing"
```

#### 3. Add cross-link in Approvals docs
**File**: `apps/docs/src/content/features/approvals.mdx`
**Line**: ~97 (Related section)
**Change**: Add team roles link to the Related section

Add this line to the Related section:
```mdx
- [Team Roles & Permissions](/team/roles) - who can approve requests
```

#### 4. Add cross-link in Audit Log docs
**File**: `apps/docs/src/content/features/audit-log.mdx`
**Change**: Add team roles link to the Related section (audit log access and export are role-gated)

Add this line to the Related section:
```mdx
- [Roles & Permissions](/team/roles) - audit log access and export require specific roles
```

#### 5. Add Team and Billing cards to docs home page
**File**: `apps/docs/src/content/index.mdx`
**Change**: Add cards for the new sections so users arriving at the docs home page can discover them

Add after the existing `</Cards>` block:
```mdx
## Manage your account

<Cards num={2}>
  <Cards.Card
    title="Team Roles & Permissions"
    href="/team/roles"
    arrow
  />
  <Cards.Card
    title="Plans & Pricing"
    href="/billing/pricing"
    arrow
  />
</Cards>
```

### Tests: None — link and content updates only.

### Success Criteria:

#### Automated Verification:
- [ ] `permissions-matrix.tsx` contains `href="https://docs.tinyops.cc/team/roles"`
- [ ] `billing-tab.tsx` contains `href="https://docs.tinyops.cc/billing/pricing"`
- [ ] `approvals.mdx` Related section includes `/team/roles` link
- [ ] `audit-log.mdx` Related section includes `/team/roles` link
- [ ] `index.mdx` includes cards for `/team/roles` and `/billing/pricing`
- [ ] No remaining references to `docs.tinyops.cc/getting-started/quickstart` as a roles link

#### Manual Verification:
- [ ] "Learn about roles" link in Settings → Team opens the correct docs page
- [ ] "Plans and pricing" link in Settings → Billing opens the docs pricing page
- [ ] Approvals and Audit Log docs pages show cross-links in Related sections
- [ ] Docs home page shows "Manage your account" section with Team and Billing cards

---

## Phase 5: Improve RolesGuard Error Messages

### Overview
The `RolesGuard` currently throws a generic "Insufficient permissions for this action" with no guidance on which role is needed. Update it to include the required role(s) in the error message.

### Implementation:

#### 1. Update RolesGuard error message
**File**: `apps/api/src/modules/auth/guards/roles.guard.ts`
**Lines**: 29-36
**Change**: Include required roles in the error message

**Note**: `organizations.controller.ts:136` also throws the identical generic message via a hardcoded check (not via the guard). That is tracked as a separate follow-up in "What We're NOT Doing" since it uses a different mechanism.

Old:
```ts
if (!requiredRoles.includes(userRole)) {
  throw new AppException({
    code: 'FORBIDDEN',
    message: 'Insufficient permissions for this action',
    status: HttpStatus.FORBIDDEN,
    recoverable: false,
  });
}
```

New:
```ts
if (!requiredRoles.includes(userRole)) {
  const rolesText = requiredRoles.join(' or ');
  throw new AppException({
    code: 'FORBIDDEN',
    message: `This action requires the ${rolesText} role. Contact your team owner to request access.`,
    status: HttpStatus.FORBIDDEN,
    recoverable: false,
  });
}
```

### Tests (write alongside implementation — TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
**File**: `apps/api/src/modules/auth/guards/roles.guard.test.ts` (may need to create or update existing test file)

- `RolesGuard`: verify error message includes required role names when access is denied
- `RolesGuard`: verify error message says "owner" when `@Roles('owner')` is the decorator
- `RolesGuard`: verify error message says "owner or admin" when `@Roles('owner', 'admin')` is used
- `RolesGuard`: verify existing passing behavior is unchanged (allowed roles still pass)

**File**: `apps/api/src/modules/team/team.controller.test.ts`
- Existing tests should continue to pass — the controller test mocks already bypass the guard

### Success Criteria:

#### Automated Verification:
- [ ] `roles.guard.ts` error message includes `requiredRoles` in the string
- [ ] All existing guard tests pass
- [ ] New tests verify role names appear in error messages
- [ ] `pnpm --filter @tinyops/api test` passes

#### Manual Verification:
- [ ] As a member, attempting an admin-only action shows "This action requires the owner or admin role"
- [ ] As a member, attempting an owner-only action shows "This action requires the owner role"

---

## Phase 6: Fix Data Inconsistencies and Incomplete Descriptions

### Overview
Fix the Pro plan team member count on the marketing pricing page, add the missing Policies category to the marketing pricing page, fix the billing tab "Seats" bug, and update invite modal role descriptions.

### Implementation:

#### 1. Fix Pro team member count on pricing page
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Line**: 40
**Change**: Update Pro team members from "1" to "3"

Old:
```ts
{ name: 'Team members', values: ['1', '1', 'Unlimited', 'Unlimited'] },
```

New:
```ts
{ name: 'Team members', values: ['1', '3', 'Unlimited', 'Unlimited'] },
```

#### 2. Add Policies category to marketing pricing page
**File**: `apps/web/src/app/(marketing)/pricing/page.tsx`
**Change**: Add the Policies section to match `PLAN_LIMITS` — currently the marketing page omits this entire category, creating a gap between the docs and the marketing site. Insert after the Team category's closing `}],` (after the `SSO / SAML` row at line 41) and before the Support category:

```ts
{ category: 'Policies', items: [
  { name: 'Protected repos', values: ['1', '10', 'Unlimited', 'Unlimited'] },
  { name: 'Max policies', values: ['2', '20', 'Unlimited', 'Unlimited'] },
]},
```

#### 3. Fix billing tab "Seats" bug
**File**: `apps/web/src/components/settings/billing-tab.tsx`
**Line**: 141
**Change**: The "Seats" usage meter reads from `usage.integrations` (integration count) instead of team member data. This displays the wrong number and the wrong label. Fix to use the correct data source.

Old:
```tsx
<UsageMini label="Seats" used={usage.integrations?.used ?? 0} limit={usage.integrations?.limit ?? 'Unlimited'} />
```

New:
```tsx
<UsageMini label="Team members" used={usage.teamMembers?.used ?? 0} limit={usage.teamMembers?.limit ?? 'Unlimited'} />
```

**Required API + type changes** (must deploy before or simultaneously with the frontend fix):

1. **Backend**: The current `getUsage()` method in `apps/api/src/modules/billing/billing.service.ts` returns `{ plan, rules, executionsPerDay, integrations }` — there is no `teamMembers` field. Add a `teamMembers: { used: number, limit: number }` field to the usage response, sourcing `used` from the org member count and `limit` from `PLAN_LIMITS[plan].maxTeamMembers`.

2. **TypeScript interface**: Update the `usage` type in `apps/web/src/lib/api-client.ts` (lines 237-242) to include the new field:
   ```ts
   usage: {
     plan: string;
     rules: { used: number; limit: number };
     executionsPerDay: { used: number; limit: number };
     integrations: { used: number; limit: number };
     teamMembers: { used: number; limit: number };
   };
   ```
   The `BillingStatusContext` at `apps/web/src/contexts/billing-status-context.tsx` derives its type from `Awaited<ReturnType<typeof apiClient.getBillingStatus>>`, so fixing `api-client.ts` will cascade correctly — no additional type changes needed.

3. **Deployment note**: The API change must be deployed before or simultaneously with the frontend change. If the web app redeploys first, `usage.teamMembers` will be undefined and the meter will show "Team members: 0 / Unlimited" — worse than the current bug. The optional chaining (`?.`) in the frontend prevents a crash but produces incorrect data.

#### 4. Update invite modal role descriptions
**File**: `apps/web/src/components/team/invite-modal.tsx`
**Lines**: 18-29
**Change**: Make role descriptions complete and accurate per the actual permissions

Old:
```ts
const roleOptions = [
  {
    value: 'admin',
    label: 'Admin',
    description: 'Create, edit, delete rules. Approve changes. Manage team members.',
  },
  {
    value: 'member',
    label: 'Member',
    description: 'View all rules. Create own rules. Request approvals.',
  },
];
```

New:
```ts
const roleOptions = [
  {
    value: 'admin',
    label: 'Admin',
    description: 'Create, edit, and delete all rules. Approve changes. Manage team and organization. Export audit log. Cannot manage billing.',
  },
  {
    value: 'member',
    label: 'Member',
    description: 'Create and edit own rules. View audit log. Cannot edit others\' rules, manage the team, or approve requests.',
  },
];
```

### Tests: Display string changes and data source fix.

### Success Criteria:

#### Automated Verification:
- [ ] `pricing/page.tsx` shows `'3'` for Pro team members
- [ ] `pricing/page.tsx` has a `Policies` category with `Protected repos` and `Max policies` rows
- [ ] `billing-tab.tsx` "Seats" meter is replaced with "Team members" using correct data source
- [ ] `invite-modal.tsx` admin description includes "Export audit log" and "Cannot manage billing"
- [ ] `invite-modal.tsx` member description includes "View audit log"
- [ ] `pnpm --filter @tinyops/web build` passes (type check)

#### Manual Verification:
- [ ] Marketing pricing page at `tinyops.cc/pricing` shows Pro plan with "3" team members
- [ ] Marketing pricing page shows Policies section with correct limits
- [ ] Billing tab shows correct team member count (not integration count) under "Team members" label
- [ ] Invite modal shows updated, accurate role descriptions
- [ ] Descriptions fit within the modal without overflow or truncation

---

## Testing Strategy

Tests are integrated into each phase above. Summary:

- **Phases 1-4**: No automated tests needed — these are static MDX content, navigation config, and link updates. Verified by docs site build + manual inspection.
- **Phase 5**: RolesGuard unit tests to verify improved error messages include required role names.
- **Phase 6**: If the billing-tab Seats fix requires API changes to add `teamMembers` to the usage response, add a unit test for the billing service to verify the response shape includes team member counts. Display string changes (invite modal, pricing page) verified by build + manual inspection.

The primary verification for this work is manual: confirming docs pages render correctly, links resolve, and in-app text is accurate.

## Data Traceability Notes

- **Execution log retention** values (30/90/90/90 days) in the pricing docs are sourced from the marketing pricing page (`pricing/page.tsx:28`) but are NOT in `PLAN_LIMITS`. Verify these values against the actual backend retention implementation during Phase 3 content writing. If the backend enforces different values, update both the docs and the marketing page.
- **Audit log retention** is a separate concept from execution log retention. The existing `audit-log.mdx:105` states Team/Business plans retain audit logs for 1 year, while execution logs have 90-day retention on all paid plans. The pricing docs table documents **execution** log retention only — this is correct and intentional. Do not conflate the two retention periods.

## Performance Considerations

None. All changes are either static documentation (zero runtime impact) or string constant updates in existing components. No new API calls, database queries, or client-side logic.

## Migration Notes

No data migration needed. All changes are additive (new docs pages, updated strings). Backward compatible — no breaking changes to any API or component interface.

## File Change Summary

| File | Action | Phase |
| --- | --- | --- |
| `apps/docs/src/content/_meta.ts` | Modify — add separator, `team`, and `billing` entries after API Reference | 1 |
| `apps/docs/src/content/team/_meta.ts` | Create | 1 |
| `apps/docs/src/content/billing/_meta.ts` | Create | 1 |
| `apps/docs/src/content/team/roles.mdx` | Create — comprehensive roles docs with split permission tables, error messages, guardrails | 2 |
| `apps/docs/src/content/billing/pricing.mdx` | Create — plan comparison with overflow wrapper, downgrade impact section | 3 |
| `apps/web/src/components/team/permissions-matrix.tsx` | Modify — fix link href (line 87) | 4 |
| `apps/web/src/components/settings/billing-tab.tsx` | Modify — update "Plans and pricing" link (line 161) | 4 |
| `apps/docs/src/content/features/approvals.mdx` | Modify — add cross-link in Related section | 4 |
| `apps/docs/src/content/features/audit-log.mdx` | Modify — add cross-link in Related section | 4 |
| `apps/docs/src/content/index.mdx` | Modify — add "Manage your account" cards section | 4 |
| `apps/api/src/modules/auth/guards/roles.guard.ts` | Modify — improve error messages (lines 29-36) | 5 |
| `apps/api/src/modules/auth/guards/roles.guard.test.ts` | Create — add error message tests | 5 |
| `apps/web/src/app/(marketing)/pricing/page.tsx` | Modify — fix Pro team member count (line 40), add Policies category | 6 |
| `apps/web/src/components/settings/billing-tab.tsx` | Modify — fix "Seats" bug to use team member data (line 141) | 6 |
| `apps/web/src/components/team/invite-modal.tsx` | Modify — update role descriptions (lines 18-29) | 6 |
| `apps/api/src/modules/billing/billing.service.ts` | Modify — add `teamMembers` to usage response (required for Seats fix) | 6 |
| `apps/web/src/lib/api-client.ts` | Modify — add `teamMembers` to usage TypeScript interface (lines 237-242) | 6 |

## References

- Original issue: [#195](https://github.com/Okekejr/tinyops/issues/195)
- Business Review: Scored 8/10 Business, 9/10 Tech, 7/10 UX — ship team roles now, pricing is bonus
- UX Review: Stripe/Vercel/Clerk patterns — grouped permissions matrix with ✓/✗, Steps for flows
- Consumer Review: Surfaced broken link trust damage, data inconsistency, generic errors, missing guardrail docs
- Permissions source of truth: `packages/shared/src/constants/permissions.ts`
- Plan limits source of truth: `packages/shared/src/constants/limits.ts`
- Doc format reference: `apps/docs/src/content/features/approvals.mdx`
