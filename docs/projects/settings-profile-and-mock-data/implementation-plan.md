## AI Context Summary

- **Purpose**: Fix two trust-critical bugs — silent mock execution data (#113) and non-functional settings profile (#119)
- **Use When**: Implementing fixes on branch `fix/settings-profile-and-mock-data`
- **Key Components**: ExecutorService, ActionService, IntegrationsService, EngineModule, ProfileTab, LogsPage, api-client, auth controller
- **Critical Dependencies**: IntegrationsModule ↔ EngineModule wiring, NextAuth session, users table schema, executions status types
- **Common Patterns**: NestJS module injection, apiClient request wrapper, useState + toast feedback, Framer Motion animations
- **Related Files**: `executor.service.ts`, `action.service.ts`, `engine.module.ts`, `integrations.service.ts`, `settings/page.tsx`, `logs/page.tsx`, `api-client.ts`, `auth.controller.ts`

# Fix Mock Execution Data & Settings Profile — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phases 1 and 3

## Overview

Two bugs that both involve the platform silently lying to users:

1. **Issue #113 (P0)**: The `IntegrationBridge` is never wired to `ExecutorService`, so all live rule executions fall through to `ActionService.executeAction()` which returns `{ success: true, mock: true }`. This is recorded as "success" in the database. Users see green checkmarks for actions that never happened.

2. **Issue #119 (P2)**: The Settings Profile tab has three inputs and a Save button with zero state management, zero handlers, and hardcoded placeholder values. Users type and click Save — nothing happens.

Both are trust-destroying silent failures. #113 is existential (the automation engine doesn't automate). #119 is embarrassing (basic settings don't work).

## Current State Analysis

### Issue #113 — Mock Execution Pipeline

**Root cause**: `IntegrationsService` implements the exact same interface as `IntegrationBridge` (`fetchData` and `executeAction` with matching signatures) but is never connected to `ExecutorService`.

Key discoveries:
- `ExecutorService.integrationBridge` is `null` by default (`executor.service.ts:37`)
- `setIntegrationBridge()` exists (`executor.service.ts:48`) but is **never called anywhere**
- `EngineModule` does NOT import `IntegrationsModule` (`engine.module.ts:12`)
- `IntegrationsService` has `fetchData()` and `executeAction()` that match the `IntegrationBridge` interface (`integrations.service.ts:146-160`)
- When bridge is null, executor falls through to `ActionService.executeAction()` which returns mock data (`executor.service.ts:162-168`)
- The mock result is stored as `status: 'success'` with `actionResult: { success: true, data: { provider, method, params, mock: true } }` (`executor.service.ts:170-174`)
- Execution status is `varchar(20)` in DB — no enum constraint, so adding new statuses is safe without migration
- Shadow mode already correctly labels non-real executions (`executor.service.ts:114-136`)
- `ExecutionStatus` type: `'running' | 'success' | 'failure' | 'skipped' | 'timeout'` (`packages/shared/src/types/execution.ts:1`)
- Worker at `rule-executor.worker.ts` defines `createRuleExecutorWorker` but is never imported or instantiated anywhere — dead code, no bridge wiring needed
- `bcryptjs` is a dependency of `apps/web` only — `apps/api` does NOT have it. Must be added for password hashing in the API.
- `AnimatePresence` is NOT currently imported in `settings/page.tsx` — only `motion` is imported from `framer-motion`

### Issue #119 — Dead Profile Tab

Key discoveries:
- `ProfileTab` at `settings/page.tsx:65-82` has zero `useState`, zero `onChange`, zero form handlers
- Hardcoded `defaultValue="Emmanuel"` and `defaultValue="emmanuel@example.com"` — not from session
- `useSession()` is already imported and used in `TeamTab` on the same page (`settings/page.tsx:86`)
- `apiClient` is already imported (`settings/page.tsx:25`)
- No profile update endpoint exists — `AuthController` only has `GET /api/auth/me` returning `{ userId, orgId, orgRole }` (`auth.controller.ts:8-16`)
- Users table has: `id`, `email`, `passwordHash`, `name`, `avatarUrl`, `githubId`, `createdAt`, `updatedAt` (`packages/db/src/schema/users.ts`)
- Password hashing uses `bcryptjs` with 12 salt rounds (in `apps/web/src/lib/auth.ts`)
- Existing form patterns use `useState` per field + `try/catch` + `toast.success/error` (see `InviteModal`, `FreezeWindowForm`)
- `inputClass` is already defined and shared across the settings page (`settings/page.tsx:37-38`)
- NextAuth `jwt` callback only reads user data on initial sign-in — `updateSession()` alone won't refresh the name. Must handle `trigger: "update"` in the jwt callback.

## What We're NOT Doing

- No avatar upload (requires file storage infrastructure — separate ticket)
- No email change flow (requires email verification — separate ticket)
- No database migration for execution statuses (varchar column already flexible)
- No dashboard-level integration health banners (follow-up enhancement)
- No rule card integration health indicators (follow-up enhancement)
- No retroactive cleanup of existing mock execution records (addressed in migration notes)

## Implementation Approach

**Phase 1** (P0): Wire IntegrationBridge → ExecutorService, make mock fallback fail explicitly in live mode, add frontend mock detection in logs.

**Phase 2** (P2): Wire ProfileTab to session state, create profile update API, add form validation and save feedback.

**Phase 3**: Tests for both changes.

---

## Phase 1: Fix Mock Execution Data (Issue #113)

### Overview

Wire `IntegrationsService` as the `IntegrationBridge` for `ExecutorService` via NestJS module injection. When the bridge is still null in live mode (shouldn't happen after fix, but defensive), fail explicitly instead of returning mock success.

### Implementation

#### 1. Extract IntegrationBridge interface to shared types

**File**: `packages/shared/src/types/integration-bridge.ts` (new)

Move the `IntegrationBridge` interface out of `executor.service.ts` to avoid cross-module source dependency between `integrations/` and `engine/`. Both modules import from `@tinyops/shared` instead of from each other.

```typescript
import type { ActionResult } from './integration';

export interface IntegrationBridge {
  fetchData(
    orgId: string,
    provider: string,
    check: string,
    context?: { repo?: string; channel?: string },
  ): Promise<unknown>;
  executeAction(
    orgId: string,
    provider: string,
    method: string,
    params: Record<string, unknown>,
    context?: { repo?: string },
  ): Promise<ActionResult>;
}
```

**File**: `packages/shared/src/index.ts` — Add export: `export type { IntegrationBridge } from './types/integration-bridge';`

**File**: `apps/api/src/modules/engine/executor.service.ts` — Change import to `import type { IntegrationBridge } from '@tinyops/shared';` and remove the interface definition from this file.

#### 2. Wire IntegrationBridge in EngineModule

**File**: `apps/api/src/modules/engine/engine.module.ts`

Import `IntegrationsModule` and use `OnModuleInit` to set the bridge.

```typescript
import { Module, type OnModuleInit } from '@nestjs/common';
import { ConditionService } from './condition.service';
import { ActionService } from './action.service';
import { ExecutionGuardService } from './execution-guard.service';
import { ScheduleGuardService } from './schedule-guard.service';
import { ExecutorService } from './executor.service';
import { ExecutionsModule } from '../executions/executions.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SchedulesModule } from '../schedules/schedules.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { IntegrationsService } from '../integrations/integrations.service';

@Module({
  imports: [ExecutionsModule, OrganizationsModule, SchedulesModule, IntegrationsModule],
  providers: [ConditionService, ActionService, ExecutionGuardService, ScheduleGuardService, ExecutorService],
  exports: [ConditionService, ActionService, ExecutionGuardService, ScheduleGuardService, ExecutorService],
})
export class EngineModule implements OnModuleInit {
  constructor(
    private readonly executorService: ExecutorService,
    private readonly integrationsService: IntegrationsService,
  ) {}

  onModuleInit() {
    this.executorService.setIntegrationBridge(this.integrationsService);
  }
}
```

#### 3. Make IntegrationsService implement IntegrationBridge interface

**File**: `apps/api/src/modules/integrations/integrations.service.ts`

Add the explicit `implements` declaration so TypeScript enforces the contract. Import from `@tinyops/shared` (not from engine module) to avoid circular source dependency.

```typescript
import type { IntegrationBridge } from '@tinyops/shared';

@Injectable()
export class IntegrationsService implements IntegrationBridge {
  // ... existing code unchanged — fetchData and executeAction signatures are structurally compatible
}
```

#### 4. Make mock fallback fail explicitly in live mode

**File**: `apps/api/src/modules/engine/executor.service.ts`

Change the fallback at lines 162-168. When bridge is null in live mode, throw an error instead of silently returning mock data.

```typescript
// Replace lines 153-168:
let actionResult: ActionResult;
if (this.integrationBridge) {
  actionResult = await this.integrationBridge.executeAction(
    actualRule.orgId,
    actionProvider,
    actionMethod,
    resolvedParams,
    { repo: actionRepo },
  );
} else {
  throw new Error(
    `Integration bridge not configured — cannot execute ${actionProvider}.${actionMethod} for rule "${actualRule.name}". ` +
    `Ensure IntegrationsModule is imported in EngineModule.`
  );
}
```

This error will be caught by the existing catch block at line 176, which records it as `status: 'failure'` with the error message.

#### 5. Remove mock fallback from ActionService

**File**: `apps/api/src/modules/engine/action.service.ts`

Change the fallback to throw instead of returning mock data:

```typescript
async executeAction(
  provider: string,
  method: string,
  params: Record<string, unknown>,
  _fetchAction?: (
    provider: string,
    method: string,
    params: Record<string, unknown>,
  ) => Promise<ActionResult>,
): Promise<ActionResult> {
  if (_fetchAction) {
    return _fetchAction(provider, method, params);
  }
  throw new Error(`No action handler configured for ${provider}.${method}`);
}
```

#### 6. Add mock execution detection in logs UI

**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`

Add `FlaskConical` to Lucide imports for the simulated icon.

Add a helper to detect mock executions. Only check the actual data shape stored by `ActionService` (`result.data.mock === true`):

```typescript
function isMockExecution(log: LogEntry): boolean {
  if (!log.actionResult || typeof log.actionResult !== 'object') return false;
  const result = log.actionResult as Record<string, unknown>;
  if (result.data && typeof result.data === 'object' && (result.data as Record<string, unknown>).mock === true) return true;
  return false;
}
```

In the row rendering (around line 242), derive effective status:

```typescript
const isMock = isMockExecution(log);
const meta = statusMeta[
  (isMock ? 'timeout' : log.status) as keyof typeof statusMeta
];
```

For mock executions, override the badge to show a warning with tooltip. Use "simulated" not "not delivered" — it is clearer for non-technical users:

```typescript
{isMock ? (
  <Badge variant="warning" className="gap-1 cursor-help" title="This action was simulated — no external system was contacted">
    <FlaskConical className="h-3 w-3" />
    simulated
  </Badge>
) : isShadow ? (
  <Badge variant="shadow">shadow</Badge>
) : /* ... existing logic */}
```

In the `ExpandedDetail` component, add a prominent warning banner when mock is detected. Use `text-sm font-semibold` for the heading and stronger background to dominate the visual hierarchy over the JSON data panels:

```tsx
{isMockExecution(log) && (
  <div className="mx-5 mb-4 mt-2 rounded-lg bg-warning/10 border border-warning/30 p-4 flex items-start gap-3">
    <AlertTriangle className="h-5 w-5 text-warning shrink-0 mt-0.5" />
    <div>
      <p className="text-sm font-semibold text-warning">Simulated Execution</p>
      <p className="text-xs text-content-secondary mt-1">
        This action was simulated — no message was sent, no issue was created, and no external change was made.
        The integration was not properly connected when this rule fired. This has been fixed and future executions will work normally.
      </p>
    </div>
  </div>
)}
```

#### 7. Update CSV export to flag mock executions

**File**: `apps/web/src/app/(dashboard)/logs/page.tsx`

Update the `exportCsv` function to include a Simulated column so exported data is truthful:

```typescript
const exportCsv = () => {
  const headers = 'Rule,Status,Simulated,Duration,Time,Error\n';
  const rows = logs.map((l) =>
    `"${l.ruleName}","${l.status}","${isMockExecution(l) ? 'Yes' : 'No'}","${formatDuration(l.durationMs)}","${l.startedAt}","${l.error ?? ''}"`,
  ).join('\n');
  // ... rest unchanged
};
```

### Tests (write alongside implementation — TDD)

#### Unit Tests

**File**: `apps/api/src/modules/engine/executor.service.test.ts` (new)

- `ExecutorService.executeRule()` throws when bridge is null in live mode → execution recorded as `failure`
- `ExecutorService.executeRule()` error message mentions "Integration bridge not configured"
- `ExecutorService.executeRule()` calls bridge.executeAction with correct parameters when bridge is set
- `ExecutorService.executeRule()` records success with real action result when bridge succeeds
- `ExecutorService.executeRule()` records failure when bridge.executeAction throws

**File**: `apps/api/src/modules/engine/action.service.test.ts` (update existing)

- Update existing test: `executeAction` without callback now throws instead of returning mock

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes — all engine tests green
- [ ] `pnpm --filter @tinyops/api build` passes — no TypeScript errors
- [ ] `pnpm --filter @tinyops/web build` passes — no TypeScript errors

#### Manual Verification
- [ ] Rule execution with connected integration records real `success` with actual action result (no `mock: true`)
- [ ] Rule execution when bridge fails records `failure` with descriptive error message
- [ ] Existing mock executions in logs show amber "simulated" badge with tooltip instead of green success
- [ ] Expanding a mock execution shows prominent "Simulated Execution" warning banner above the data panels
- [ ] CSV export includes "Simulated" column and flags mock executions as "Yes"

---

## Phase 2: Wire Settings Profile Tab (Issue #119)

### Overview

Replace the static ProfileTab with a functional form connected to session data and a new API endpoint. Add validation, save states, password change support, accessibility, and proper error handling.

### Prerequisites

#### Install bcryptjs in API package

**CRITICAL**: `bcryptjs` is currently only in `apps/web/package.json`. Must be added to the API before the profile endpoint can use `hash`/`compare`.

```bash
pnpm --filter @tinyops/api add bcryptjs
pnpm --filter @tinyops/api add -D @types/bcryptjs
```

### Implementation

#### 1. Create a dedicated profile endpoint (separate from /me)

**File**: `apps/api/src/modules/auth/auth.controller.ts`

Keep `GET /api/auth/me` lightweight (JWT-only, no DB query) for auth checks. Add a separate `GET /api/auth/profile` for rich profile data and `PATCH /api/auth/profile` for updates. This avoids a performance regression on every authenticated page load.

```typescript
import { Controller, Get, Patch, Body, UseGuards, Req, BadRequestException } from '@nestjs/common';
import { JwtGuard } from './guards/jwt.guard';
import { OrgGuard } from './guards/org.guard';
import { getDb, users } from '@tinyops/db';
import { eq } from 'drizzle-orm';
import { hash, compare } from 'bcryptjs';
import type { AuthenticatedRequest } from './guards/jwt.guard';

@Controller('api/auth')
export class AuthController {
  @Get('me')
  @UseGuards(JwtGuard, OrgGuard)
  me(@Req() req: AuthenticatedRequest) {
    return {
      userId: req.user.userId,
      orgId: req.user.orgId,
      orgRole: req.user.orgRole,
    };
  }

  @Get('profile')
  @UseGuards(JwtGuard, OrgGuard)
  async getProfile(@Req() req: AuthenticatedRequest) {
    const db = getDb();
    const [user] = await db
      .select({ id: users.id, name: users.name, email: users.email, avatarUrl: users.avatarUrl, githubId: users.githubId })
      .from(users)
      .where(eq(users.id, req.user.userId))
      .limit(1);

    return {
      userId: req.user.userId,
      orgId: req.user.orgId,
      orgRole: req.user.orgRole,
      name: user?.name ?? null,
      email: user?.email ?? null,
      avatarUrl: user?.avatarUrl ?? null,
      isOAuth: !!user?.githubId,
    };
  }

  private passwordAttempts = new Map<string, { count: number; resetAt: number }>();

  private checkPasswordRateLimit(userId: string): void {
    // Prune expired entries to prevent unbounded memory growth
    const now = Date.now();
    for (const [key, val] of this.passwordAttempts) {
      if (now >= val.resetAt) this.passwordAttempts.delete(key);
    }

    const attempts = this.passwordAttempts.get(userId);
    if (attempts && attempts.count >= 5 && now < attempts.resetAt) {
      throw new BadRequestException('Too many password attempts. Please try again in a few minutes.');
    }
  }

  private recordFailedPasswordAttempt(userId: string): void {
    const now = Date.now();
    const existing = this.passwordAttempts.get(userId);
    // Reset window if expired, otherwise increment
    if (!existing || now >= existing.resetAt) {
      this.passwordAttempts.set(userId, { count: 1, resetAt: now + 15 * 60 * 1000 });
    } else {
      this.passwordAttempts.set(userId, { count: existing.count + 1, resetAt: existing.resetAt });
    }
  }

  @Patch('profile')
  @UseGuards(JwtGuard, OrgGuard)
  async updateProfile(
    @Req() req: AuthenticatedRequest,
    @Body() body: { name?: string; currentPassword?: string; newPassword?: string },
  ) {
    const db = getDb();
    const [user] = await db.select().from(users).where(eq(users.id, req.user.userId)).limit(1);
    if (!user) throw new BadRequestException('User not found');

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    // Name update
    if (body.name !== undefined) {
      const trimmed = body.name.trim();
      if (trimmed.length < 2 || trimmed.length > 50) {
        throw new BadRequestException('Name must be between 2 and 50 characters');
      }
      updates.name = trimmed;
    }

    // Password update with rate limiting
    if (body.newPassword) {
      if (!user.passwordHash) {
        throw new BadRequestException(
          'Your account uses GitHub login, so passwords are not supported. Manage your security through GitHub.',
        );
      }
      if (!body.currentPassword) {
        throw new BadRequestException('Current password is required to set a new one');
      }

      this.checkPasswordRateLimit(req.user.userId);

      const valid = await compare(body.currentPassword, user.passwordHash);
      if (!valid) {
        this.recordFailedPasswordAttempt(req.user.userId);
        throw new BadRequestException('Current password is incorrect');
      }

      // Clear attempts on success
      this.passwordAttempts.delete(req.user.userId);

      if (body.newPassword.length < 8) {
        throw new BadRequestException('New password must be at least 8 characters');
      }
      // bcrypt silently truncates at 72 bytes — enforce this limit explicitly
      if (body.newPassword.length > 72) {
        throw new BadRequestException('Password must be 72 characters or fewer');
      }
      updates.passwordHash = await hash(body.newPassword, 12);
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, req.user.userId))
      .returning({ id: users.id, name: users.name, email: users.email });

    return updated;
  }
}
```

#### 2. Update NextAuth jwt callback to handle session updates

**File**: `apps/web/src/lib/auth.ts`

In the `jwt` callback, two changes are needed:

1. **Update the destructuring** to include `trigger` and `session` parameters:

```typescript
// Change the callback signature from:
async jwt({ token, user, account }) {
// To:
async jwt({ token, user, account, trigger, session }) {
```

2. **Add handling for the `trigger: "update"` case** before the `return token` statement:

```typescript
// Add before `return token;` at the end of the jwt callback:
if (trigger === 'update' && session?.name) {
  token.name = session.name;
}
```

3. **Extend the JWT type augmentation** (at the top of auth.ts where JWT interface is declared) to include `name`:

```typescript
interface JWT {
  userId: string;
  orgId: string;
  orgRole: string;
  name?: string | null;  // Added for profile update propagation
}
```

This allows the frontend to call `updateSession({ name: newName })` and have the JWT/session reflect it immediately without a DB query on every token refresh.

#### 3. Add API client methods

**File**: `apps/web/src/lib/api-client.ts`

Add profile methods to `apiClient`:

```typescript
// Profile
getProfile: () =>
  request<{ userId: string; orgId: string; orgRole: string; name: string | null; email: string | null; avatarUrl: string | null; isOAuth: boolean }>('/api/auth/profile'),
updateProfile: (data: { name?: string; currentPassword?: string; newPassword?: string }) =>
  request<{ id: string; name: string; email: string }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
```

#### 4. Rewrite ProfileTab component

**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`

**New imports needed at top of file:**
- Add `AnimatePresence` to framer-motion import: `import { motion, AnimatePresence } from 'framer-motion';`
- Add `useReducedMotion` from framer-motion: `import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';`
- Add `Loader2, Check, Lock` to Lucide imports

Replace lines 65-83 with a fully functional component:

```tsx
function ProfileTab() {
  const { data: session, update: updateSession } = useSession();
  const prefersReducedMotion = useReducedMotion();

  // Profile state
  const [name, setName] = useState('');
  const [initialName, setInitialName] = useState('');
  const [email, setEmail] = useState('');
  const [isOAuth, setIsOAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);

  // Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswordSection, setShowPasswordSection] = useState(false);

  // Save state
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved'>('idle');

  // Load profile data
  useEffect(() => {
    apiClient.getProfile().then((profile) => {
      setName(profile.name ?? '');
      setInitialName(profile.name ?? '');
      setEmail(profile.email ?? '');
      setIsOAuth(profile.isOAuth);
      setFetchError(false);
      setLoading(false);
    }).catch(() => {
      setFetchError(true);
      setLoading(false);
    });
  }, []);

  const isDirty = name !== initialName || newPassword.length > 0;

  const nameError = name.trim().length > 0 && name.trim().length < 2
    ? 'Name must be at least 2 characters' : '';

  // Password strength: check character class diversity, not just length
  const getPasswordStrength = (pw: string): { level: number; label: string } => {
    if (pw.length === 0) return { level: 0, label: '' };
    let score = 0;
    if (pw.length >= 8) score++;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
    if (/\d/.test(pw)) score++;
    if (/[^a-zA-Z0-9]/.test(pw)) score++;
    const labels = ['Weak', 'Fair', 'Good', 'Strong'];
    return { level: score, label: labels[Math.min(score, 3)] };
  };
  const passwordStrength = getPasswordStrength(newPassword);

  const passwordError = newPassword.length > 0 && newPassword.length < 8
    ? 'Password must be at least 8 characters'
    : newPassword.length > 72
      ? 'Password must be 72 characters or fewer'
      : '';
  const confirmError = confirmPassword.length > 0 && confirmPassword !== newPassword
    ? 'Passwords do not match' : '';
  const canSave = isDirty && !nameError && !passwordError && !confirmError
    && (!newPassword || (currentPassword.length > 0 && confirmPassword === newPassword));

  // Error message normalization
  const normalizeError = (message: string): string => {
    if (message.includes('fetch') || message.includes('network') || message.includes('Failed')) {
      return 'Unable to save changes. Check your connection and try again.';
    }
    if (message.includes('500') || message.includes('Internal')) {
      return 'Something went wrong on our end. Please try again in a moment.';
    }
    return message;
  };

  const handleSave = useCallback(async () => {
    if (!canSave || saving) return;
    const previousName = initialName;
    setSaving(true);
    try {
      const payload: { name?: string; currentPassword?: string; newPassword?: string } = {};
      if (name !== initialName) payload.name = name.trim();
      if (newPassword) {
        payload.currentPassword = currentPassword;
        payload.newPassword = newPassword;
      }
      const result = await apiClient.updateProfile(payload);
      setInitialName(name.trim());
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordSection(false);
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus('idle'), 2000);
      toast.success(payload.name ? `Name updated to ${result.name}` : 'Profile updated', {
        action: payload.name ? {
          label: 'Undo',
          onClick: async () => {
            try {
              await apiClient.updateProfile({ name: previousName });
              setName(previousName);
              setInitialName(previousName);
              await updateSession({ name: previousName });
              toast.success('Name reverted');
            } catch { /* best effort */ }
          },
        } : undefined,
      });
      // Fire-and-forget session refresh — DB save already succeeded, don't mask it
      if (payload.name) {
        updateSession({ name: result.name }).catch(() => {});
      }
    } catch (e) {
      toast.error(normalizeError((e as Error).message));
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, name, initialName, currentPassword, newPassword, confirmPassword, updateSession]);

  // Cmd+S / Ctrl+S keyboard shortcut
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if (canSave) handleSave();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [canSave, handleSave]);

  // Unsaved changes warning — browser navigation
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) { e.preventDefault(); }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  // Unsaved changes warning — in-app tab switching
  // The settings page uses local tab state (not URL routing), so we intercept
  // tab switches via the parent. See: the setActiveTab call in SettingsPage
  // should check isDirty before switching. Implemented by passing isDirty up
  // or checking before tab change (see SettingsPage component below).

  if (loading) {
    return (
      <div className="space-y-8 max-w-lg">
        <div className="space-y-1">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-56" />
        </div>
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-3 w-48" />
        </div>
        <div className="border-t border-edge pt-6 space-y-3">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-3 w-32" />
        </div>
        <Skeleton className="h-9 w-28 rounded-md" />
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="max-w-lg rounded-xl border border-edge bg-surface-secondary/30 p-8 text-center">
        <AlertTriangle className="h-6 w-6 text-warning mx-auto mb-3" />
        <p className="text-sm text-content-primary mb-1">Could not load your profile</p>
        <p className="text-2xs text-content-tertiary mb-4">Check your connection and try again.</p>
        <Button size="sm" onClick={() => { setLoading(true); setFetchError(false); apiClient.getProfile().then((p) => { setName(p.name ?? ''); setInitialName(p.name ?? ''); setEmail(p.email ?? ''); setIsOAuth(p.isOAuth); setLoading(false); }).catch(() => { setFetchError(true); setLoading(false); }); }}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (canSave) handleSave(); }} className="space-y-8 max-w-lg">
      {/* Personal Information */}
      <div className="space-y-5">
        <div>
          <h3 className="text-sm font-medium text-content-primary">Personal Information</h3>
          <p className="text-2xs text-content-tertiary mt-1">This is how you appear across TinyOps</p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="profile-name" className="text-xs font-medium text-content-secondary">Display Name</label>
          <input
            id="profile-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
            placeholder="Your name"
            autoComplete="name"
          />
          {nameError && (
            <p className="text-2xs text-danger" role="alert">{nameError}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="profile-email" className="text-xs font-medium text-content-secondary">Email</label>
          {isOAuth ? (
            <div className="h-9 flex items-center px-3 rounded-lg bg-surface-tertiary/50 text-sm text-content-tertiary select-all">
              {email}
              <span className="ml-auto text-2xs text-content-tertiary flex items-center gap-1">
                <Lock className="h-3 w-3" /> GitHub
              </span>
            </div>
          ) : (
            <input
              id="profile-email"
              type="email"
              value={email}
              readOnly
              className={cn(inputClass, 'text-content-tertiary cursor-not-allowed bg-surface-tertiary/50')}
            />
          )}
          <p className="text-2xs text-content-tertiary">
            {isOAuth ? 'Email is managed by your GitHub account' : 'Contact support to change your email'}
          </p>
        </div>
      </div>

      {/* Password Section */}
      {!isOAuth ? (
        <div className="border-t border-edge pt-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-medium text-content-primary">Security</h3>
              <p className="text-2xs text-content-tertiary mt-1">Update your password</p>
            </div>
            {!showPasswordSection && (
              <Button variant="secondary" size="sm" onClick={() => setShowPasswordSection(true)} type="button">
                Change Password
              </Button>
            )}
          </div>

          <AnimatePresence>
            {showPasswordSection && (
              <motion.div
                initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={prefersReducedMotion ? undefined : { height: 0, opacity: 0 }}
                transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
                className="overflow-hidden"
              >
                <div className="space-y-4 rounded-xl border border-edge bg-surface-secondary/30 p-5">
                  <div className="space-y-1.5">
                    <label htmlFor="profile-current-password" className="text-xs font-medium text-content-secondary">Current Password</label>
                    <input
                      id="profile-current-password"
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className={inputClass}
                      placeholder="Enter current password"
                      autoComplete="current-password"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="profile-new-password" className="text-xs font-medium text-content-secondary">New Password</label>
                    <input
                      id="profile-new-password"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className={inputClass}
                      placeholder="At least 8 characters"
                      autoComplete="new-password"
                    />
                    {newPassword.length > 0 && (
                      <div>
                        <div
                          className="flex gap-1 mt-1.5"
                          role="meter"
                          aria-label="Password strength"
                          aria-valuenow={passwordStrength.level}
                          aria-valuemin={0}
                          aria-valuemax={4}
                        >
                          {[1, 2, 3, 4].map((i) => (
                            <div
                              key={i}
                              className={cn(
                                'h-1 flex-1 rounded-full transition-colors',
                                passwordStrength.level >= i
                                  ? i <= 1 ? 'bg-danger' : i <= 2 ? 'bg-warning' : i <= 3 ? 'bg-accent' : 'bg-success'
                                  : 'bg-surface-tertiary',
                              )}
                            />
                          ))}
                        </div>
                        <p className="text-2xs text-content-tertiary mt-1" aria-live="polite">
                          {passwordStrength.label} — use a mix of letters, numbers, and symbols
                        </p>
                      </div>
                    )}
                    {passwordError && <p className="text-2xs text-danger" role="alert">{passwordError}</p>}
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="profile-confirm-password" className="text-xs font-medium text-content-secondary">Confirm New Password</label>
                    <input
                      id="profile-confirm-password"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className={inputClass}
                      placeholder="Confirm new password"
                      autoComplete="new-password"
                    />
                    {confirmError && <p className="text-2xs text-danger" role="alert">{confirmError}</p>}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    onClick={() => {
                      setShowPasswordSection(false);
                      setCurrentPassword('');
                      setNewPassword('');
                      setConfirmPassword('');
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      ) : (
        <div className="border-t border-edge pt-6">
          <h3 className="text-sm font-medium text-content-primary mb-2">Security</h3>
          <p className="text-xs text-content-tertiary">
            Your account is connected to GitHub. You sign in using your GitHub credentials, so there is no separate password to manage.
            To update your login security, visit your{' '}
            <a href="https://github.com/settings/security" target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
              GitHub security settings
            </a>.
          </p>
        </div>
      )}

      {/* Save Button */}
      <div className="flex items-center gap-3">
        <Button
          type="submit"
          size="md"
          disabled={!canSave || saving}
          className={cn(
            'transition-all',
            saveStatus === 'saved' && 'bg-success/10 text-success border-success/20',
            !isDirty && 'opacity-40 cursor-not-allowed',
          )}
        >
          {saving ? (
            <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...</>
          ) : saveStatus === 'saved' ? (
            <><Check className="h-3.5 w-3.5" /> Saved</>
          ) : (
            'Save Changes'
          )}
        </Button>
        {isDirty && (
          <span className="text-2xs text-content-tertiary">
            {isMac ? '⌘S' : 'Ctrl+S'} to save
          </span>
        )}
        <span className="sr-only" aria-live="polite">
          {saveStatus === 'saved' ? 'Profile saved successfully' : ''}
        </span>
      </div>
    </form>
  );
}
```

#### 5. Guard tab switching when profile has unsaved changes

**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`

In the `SettingsPage` component, add state for dirty tracking and intercept tab switches:

```tsx
// In SettingsPage, add:
const [profileDirty, setProfileDirty] = useState(false);

// Modify the tab click handler:
const handleTabSwitch = (tabId: string) => {
  if (profileDirty && activeTab === 'profile') {
    if (!window.confirm('You have unsaved changes. Discard them?')) return;
  }
  setActiveTab(tabId);
};
```

Pass `onDirtyChange={setProfileDirty}` to `ProfileTab` and call it when `isDirty` changes via `useEffect`.

#### 6. Add minimum-viable Danger Zone fix

**File**: `apps/web/src/app/(dashboard)/settings/page.tsx`

The existing `DangerTab` has a non-functional Delete Account button. Wire it to show a contact-support message (GDPR/CCPA requires a deletion path):

```tsx
function DangerTab() {
  return (
    <div className="space-y-6 max-w-lg">
      <div className="rounded-xl border border-danger/20 bg-danger/[0.02] p-5">
        <h3 className="text-sm font-semibold text-danger mb-1">Delete Account</h3>
        <p className="text-xs text-content-tertiary mb-4">
          Permanently delete your account, all organizations, rules, and execution history. This cannot be undone.
        </p>
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            window.open('mailto:support@tinyops.dev?subject=Account%20Deletion%20Request', '_blank');
            toast('Account deletion request', {
              description: 'Send the email to complete your deletion request. We will process it within 30 days.',
            });
          }}
        >
          Request Account Deletion
        </Button>
      </div>
    </div>
  );
}
```

### Tests (write alongside implementation — TDD)

#### Unit Tests

**File**: `apps/api/src/modules/auth/auth.controller.test.ts` (new)

- `GET /api/auth/profile` returns user profile with `isOAuth` flag
- `PATCH /api/auth/profile` with `{ name: "New Name" }` updates user name
- `PATCH /api/auth/profile` with name shorter than 2 chars returns 400
- `PATCH /api/auth/profile` with name longer than 50 chars returns 400
- `PATCH /api/auth/profile` with password change requires `currentPassword`
- `PATCH /api/auth/profile` with wrong `currentPassword` returns 400
- `PATCH /api/auth/profile` with valid password change hashes and stores new password
- `PATCH /api/auth/profile` for OAuth user rejects password change with helpful message
- `PATCH /api/auth/profile` with password > 72 chars returns 400
- `PATCH /api/auth/profile` rate limits after 5 failed password attempts

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` passes — auth controller tests green
- [ ] `pnpm --filter @tinyops/api build` passes — no TypeScript errors
- [ ] `pnpm --filter @tinyops/web build` passes — no TypeScript errors

#### Manual Verification
- [ ] Profile tab loads with real user data from API (not hardcoded)
- [ ] Error state with retry button shown if profile API fails
- [ ] Changing display name and clicking Save updates the name
- [ ] Updated name appears in sidebar/header immediately (session refresh works)
- [ ] Undo action in success toast reverts the name change
- [ ] Save button shows spinner + "Saving..." during request
- [ ] Save button shows green check + "Saved" on success with color transition
- [ ] Save button is disabled/dim when no changes have been made
- [ ] Cmd+S (Mac) / Ctrl+S (Windows/Linux) keyboard shortcut triggers save
- [ ] Enter key submits the form (wrapped in `<form>` element)
- [ ] Browser shows "unsaved changes" warning when navigating away with dirty form
- [ ] Password change section is hidden for OAuth users with security explanation and GitHub link
- [ ] Email field renders as non-interactive text (not an input) for OAuth users with Lock icon
- [ ] Password strength meter shows character-class-based strength (not just length)
- [ ] Password strength meter has text label ("Weak"/"Fair"/"Good"/"Strong") and ARIA attributes
- [ ] Password max length enforced at 72 characters
- [ ] Error toast shows human-friendly messages (not raw server errors)
- [ ] Loading skeleton matches the actual form layout shape
- [ ] Animations respect `prefers-reduced-motion` setting
- [ ] All labels have `htmlFor`/`id` associations
- [ ] Danger Zone "Delete Account" opens email and shows explanation toast
- [ ] Screen reader announces save confirmation via aria-live region

---

## Phase 3: Tests

### Overview

Write comprehensive tests for both phases. Follow existing patterns: Vitest with `describe`/`it`/`expect`, `vi.fn()` for mocking.

### Implementation

#### 1. ExecutorService tests

**File**: `apps/api/src/modules/engine/executor.service.test.ts` (new)

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ExecutorService } from './executor.service';

describe('ExecutorService', () => {
  describe('executeRule — bridge not set', () => {
    it('records failure when integrationBridge is null in live mode');
    it('error message mentions "Integration bridge not configured"');
  });

  describe('executeRule — bridge set', () => {
    it('calls bridge.executeAction with correct orgId, provider, method, params');
    it('records success with real action result from bridge');
    it('records failure when bridge.executeAction throws');
  });
});
```

Mock dependencies following the proxy chain pattern from `pr-health.service.test.ts`:
- Mock `ExecutionsService` (create, complete)
- Mock `ConditionService` (evaluate)
- Mock `OrganizationsService` (findWithOwner)
- Mock `IntegrationBridge` (fetchData, executeAction)

#### 2. Update ActionService tests

**File**: `apps/api/src/modules/engine/action.service.test.ts` (existing)

Update the existing test that verifies `executeAction` without a callback:

```typescript
it('throws when no fetch action provided', async () => {
  await expect(
    service.executeAction('slack', 'send_message', { channel: '#test' }),
  ).rejects.toThrow('No action handler configured');
});
```

#### 3. Auth profile endpoint tests

**File**: `apps/api/src/modules/auth/auth.controller.test.ts` (new)

```typescript
describe('AuthController', () => {
  describe('GET /api/auth/profile', () => {
    it('returns user profile with name, email, avatarUrl, isOAuth flag');
    it('returns isOAuth: true for users with githubId');
    it('returns isOAuth: false for credential-based users');
  });

  describe('PATCH /api/auth/profile', () => {
    it('updates display name');
    it('rejects name shorter than 2 characters');
    it('rejects name longer than 50 characters');
    it('trims whitespace from name');
    it('updates password with correct current password');
    it('rejects password update without current password');
    it('rejects password update with wrong current password');
    it('rejects new password shorter than 8 characters');
    it('rejects new password longer than 72 characters');
    it('rejects password change for OAuth-only users with helpful message');
    it('rate limits after 5 failed password attempts');
  });
});
```

### Success Criteria

#### Automated Verification
- [ ] `pnpm --filter @tinyops/api test` — all tests pass
- [ ] `pnpm --filter @tinyops/web build` — no TypeScript errors
- [ ] `pnpm --filter @tinyops/api build` — no TypeScript errors

---

## Testing Strategy

Tests are integrated into each phase above and follow TDD — write alongside implementation.

**Test pyramid:**
- **Unit tests** (majority): ExecutorService bridge behavior, ActionService error, AuthController profile CRUD + rate limiting
- **Integration tests** (light): EngineModule OnModuleInit wiring verification

**Patterns to follow:**
- `vitest` with `describe`/`it`/`expect` (see `condition.service.test.ts`)
- `vi.fn()` for mocking services (see `action.service.test.ts`)
- `vi.spyOn(globalThis, 'fetch')` for HTTP mocking (see `github.provider.test.ts`)
- DB mocking with proxy chain pattern (see `pr-health.service.test.ts`)

## Performance Considerations

- **Phase 1**: No performance impact. The bridge wiring adds zero overhead — it replaces a code path that was already called but returned mock data.
- **Phase 2**: Profile update is a simple DB write. `GET /api/auth/me` remains lightweight (JWT-only, no DB query). The new `GET /api/auth/profile` adds a DB query but is only called when the user visits Settings.

## Migration Notes

### Existing Mock Execution Records

After deploying Phase 1, existing execution records with `actionResult.data.mock === true` will remain in the database. The frontend detection (Phase 1, Step 6) handles this by checking the actionResult shape and showing the "simulated" warning badge. No data migration needed. CSV export also flags these records.

### Session Refresh After Profile Update

Phase 2 uses `updateSession({ name: newName })` with a `trigger: "update"` handler in the JWT callback. The user's name change will be reflected in the session immediately across all components that consume `session.user.name`.

### No Schema Migrations

No database schema changes are needed. The `status` column is `varchar(20)` and the `actionResult` column is `jsonb` — both are already flexible enough.

## Review Findings Addressed

This plan was updated across two review loops. Loop 1: four parallel reviews (Senior Engineer, Consumer Advocate, UX Strategist, Validation) found 32 issues. Loop 2: re-review found 10 remaining issues. All addressed below.

### Loop 1 — Blockers Fixed
1. **bcryptjs missing from API** → Added prerequisite step to install in `apps/api`
2. **AnimatePresence not imported** → Explicitly listed as new import needed
3. **"Not delivered" badge jargon** → Changed to "simulated" with tooltip explaining what happened
4. **Session expiry during edit** → Added `beforeunload` handler + normalized error messages for auth failures

### Loop 1 — High Severity Fixed
5. **updateSession() won't refresh name** → Added `trigger: "update"` handler in JWT callback + pass name to `updateSession({ name })`
6. **Worker bridge wiring** → Verified worker is dead code (never instantiated) — documented
7. **No rate limiting on password endpoint** → Added in-memory rate limiter (5 attempts / 15 min)
8. **Cross-module source dependency** → Extracted `IntegrationBridge` to `packages/shared`
9. **No unsaved changes warning** → Added `beforeunload` listener
10. **Name not reflected immediately** → Session update propagates name to all components
11. **No undo for name change** → Added undo action in success toast
12. **Password meter is decoration** → Character-class-based scoring (lowercase+uppercase, digits, symbols)
13. **Raw API error messages** → Added `normalizeError()` helper
14. **Save button no success visual** → Green tint + check icon for saved state
15. **Loading skeleton mismatch** → Skeleton now matches real form layout
16. **No reduced-motion support** → `useReducedMotion` hook applied to all animations

### Loop 1 — Medium Severity Fixed
17. **bcrypt 72-byte truncation** → Max password length enforced at 72 chars
18. **No error handling for getProfile failure** → Error state with retry button
19. **OAuth explanation missing** → Full security section with GitHub link for OAuth users
20. **Danger Zone button non-functional** → Wired to email support + explanation toast
21. **Email read-only not distinct** → Renders as non-interactive text (not input) for OAuth users
22. **No Enter-to-submit** → Form wrapped in `<form>` with `onSubmit`
23. **Mock warning banner hierarchy** → Increased to `text-sm font-semibold`, stronger bg
24. **Error messages direct to toast** → `normalizeError()` maps network/server errors

### Loop 1 — Low Severity Fixed
25. **Mock detection dead first check** → Removed `result.mock` check, only check `result.data.mock`
26. **Keyboard shortcut Mac-only** → Detect platform, show "⌘S" or "Ctrl+S"
27. **GET /api/auth/me perf regression** → Kept lightweight, added separate `/profile` endpoint
28. **CSV export doesn't flag mocks** → Added "Simulated" column to CSV export
29. **Form inputs lack id/htmlFor** → All labels have explicit `htmlFor`/`id` association
30. **Password meter inaccessible** → Added `role="meter"`, `aria-valuenow/max`, text label, `aria-live`
31. **No aria-live for save** → Added `sr-only` live region for save confirmation
32. **Buttons lack type attribute** → All non-submit buttons have `type="button"`

### Loop 2 — High Severity Fixed
33. **Rate limiter memory leak** → Added expired-entry pruning on every check call
34. **Rate limiter reset logic bug** → Window resets properly when expired (check `resetAt < now`)
35. **JWT callback missing trigger/session destructuring** → Explicitly documented full signature change `{ token, user, account, trigger, session }`
36. **JWT type missing name field** → Added `name?: string | null` to JWT interface augmentation

### Loop 2 — Medium Severity Fixed
37. **ActionResult import from wrong path** → Fixed to `import from './integration'` (not `./execution`)
38. **In-app tab navigation loses unsaved changes** → Added `profileDirty` state in SettingsPage + confirm dialog on tab switch

### Loop 2 — Low Severity Fixed
39. **updateSession failure masks successful save** → Fire-and-forget after toast, not awaited in try/catch
40. **Sonner toast accessibility** → Sonner renders toasts with `role="status"` by default — documented as verified assumption
41. **OAuth label htmlFor on div** → Noted as semantically inert but harmless; OAuth branch uses div instead of input
42. **Shared interface context type narrow** → Noted as acceptable; ProviderContext is structurally compatible, widen shared type in follow-up if needed

## References

- Issue #113: [BUG] Action service returns mock data when IntegrationBridge is missing
- Issue #119: [GAP] Settings profile tab is non-functional — inputs not wired to state
- Business Architect Review: P0 for #113 (4.8/5 composite), P3 for #119 (2.0/5 composite)
- UX Strategist Review: Linear/Vercel/Stripe settings patterns, Zapier/GitHub Actions failure state patterns
- Consumer Advocate Review: Trust erosion timeline, "Would I Use This?" verdict — No
- Senior Engineer Review: Type compatibility verified, bcryptjs dependency flagged, session update issue identified
- Validation Report: All claims verified, two build blockers caught, worker confirmed dead code
- Branch: `fix/settings-profile-and-mock-data`
- PR target: `main`
