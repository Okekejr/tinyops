## AI Context Summary

- **Purpose**: Replace manual GitHub repo input with a searchable repo picker in the rule builder, simplify connection modal to PAT-only
- **Use When**: Implementing GitHub issue #7 (GitHub repo picker UX)
- **Key Components**: Integrations page, rule builder (condition-editor, action-picker), GitHub provider, integrations controller/service, api-client, shared types
- **Critical Dependencies**: GitHub REST API (`/user`, `/user/repos`), existing encrypted credentials migration, Framer Motion, Drizzle ORM
- **Common Patterns**: BaseProvider inheritance, AES-256-GCM credential encryption, NestJS guards (JwtGuard, OrgGuard), React controlled components with `onChange` callbacks
- **Related Files**: `apps/web/src/app/(dashboard)/integrations/page.tsx`, `apps/web/src/components/rule-builder/condition-editor.tsx`, `apps/web/src/components/rule-builder/action-picker.tsx`, `apps/api/src/modules/integrations/providers/github.provider.ts`, `apps/api/src/modules/integrations/integrations.controller.ts`, `apps/api/src/modules/integrations/integrations.service.ts`, `apps/web/src/lib/api-client.ts`

# GitHub Repo Picker UX — Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files in Phase 2 and Phase 4

## Overview

Replace the current GitHub integration flow — which requires users to manually type `owner/repo` during connection — with a two-step approach: (1) connect with PAT only, (2) select repos per-rule via a searchable dropdown. This aligns with the UX patterns of Vercel, Railway, and Netlify, reduces onboarding friction, and enables multi-repo rules.

## Current State Analysis

### How it works today:
- **Connection modal** (`integrations/page.tsx:37`): GitHub collects two fields — `token` (PAT) and `repo` (manual `owner/repo` input)
- **Credentials stored**: `{ token, repo }` encrypted as a single blob via AES-256-GCM (`integrations.service.ts:41`)
- **Rule builder**: Neither `condition-editor.tsx` nor `action-picker.tsx` has a repo selector — they assume the repo comes from integration credentials
- **GitHub provider** (`github.provider.ts:35-36`): Every `fetchData()` and `executeAction()` call reads `creds.repo` directly
- **Validation** (`github.provider.ts:86-93`): Only validates token via `GET /user` — does not check scopes or repo access

### Key constraints:
- Existing integrations have `{ token, repo }` in encrypted credentials — must maintain backward compatibility
- No combobox/dropdown/popover UI components exist — need to build the repo picker from scratch
- `BaseProvider` has no `listRepos()` concept — GitHub-specific extension needed
- `conditionConfig` and `actionConfig` in the rules table are JSONB — can be extended without schema migration

## What We're NOT Doing

- **OAuth flow** — PAT-only for now; OAuth adds callback URLs, token refresh, GitHub App registration
- **Repo management page** — Phase 2 (separate PR); stretch goal from the issue
- **Branch selector** — Future extension after repo picker is validated
- **Database schema migration** — Repo is stored in JSONB configs, not a dedicated column
- **Changing other providers** — Only GitHub gets a repo picker; Vercel/Supabase/Slack unchanged

## Success Metrics

- **Activation rate**: % of users who successfully connect GitHub increases by 20% (measure over 30 days)
- **Rule creation completion**: % of started rules that get saved increases (instrument baseline before shipping)
- **Support tickets**: Reduction in "how do I connect GitHub" questions

## Review Trigger

Re-evaluate this approach if more than 30% of users have 50+ repos — signals need for org-level filtering or GitHub App install flow instead of PAT.

## Implementation Approach

Four sequential phases, each independently testable:

1. **Backend: GitHub provider + API endpoint** — Add `listRepos()` method, new controller endpoint, scope validation
2. **Backend tests** — Unit tests for provider and integration tests for the endpoint
3. **Frontend: Connection modal simplification** — Remove repo field, add scope hint, show username on success
4. **Frontend: Repo picker in rule builder** — New `RepoPickerCombobox` component, integrate into condition-editor and action-picker

---

## Phase 1: Backend — GitHub Provider & API Endpoint

### Overview
Add a `listRepos()` method to the GitHub provider, expose it via a new API endpoint, and update `validateCredentials()` to check for the `repo` scope. Update `fetchData()` and `executeAction()` to accept repo from rule config with fallback to credentials.

### Implementation:

#### 1. Update GitHub Provider
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: Add `listRepos()` method, enhance `validateCredentials()` to return username and check scopes, update `fetchData()`/`executeAction()` to accept repo override.

```typescript
// New method — list repos accessible to the authenticated user
async listRepos(
  creds: IntegrationCredentials,
  options: { page?: number; perPage?: number; search?: string } = {},
): Promise<{ repos: GitHubRepo[]; hasMore: boolean }> {
  const { page = 1, perPage = 30, search } = options;
  const h = this.headers(creds);

  // For legacy credentials that lack _username, fetch it first
  let username = creds._username as string | undefined;
  if (!username) {
    const user = await this.httpGet('https://api.github.com/user', h) as { login: string };
    username = user.login;
  }

  let url = `https://api.github.com/user/repos?per_page=${perPage}&page=${page}&sort=updated&affiliation=owner,collaborator,organization_member`;
  if (search) {
    // Use GitHub search API for server-side filtering
    url = `https://api.github.com/search/repositories?q=${encodeURIComponent(search)}+in:name+user:${encodeURIComponent(username)}&per_page=${perPage}&page=${page}&sort=updated`;
  }

  const data = await this.httpGet(url, h);
  // ... parse response, return { repos, hasMore }
}
```

```typescript
// Enhanced validateCredentials — returns enriched credentials (not mutation)
async validateCredentials(creds: IntegrationCredentials): Promise<{ valid: boolean; enriched: IntegrationCredentials }> {
  const res = await fetch('https://api.github.com/user', { headers: this.headers(creds) });
  if (!res.ok) return { valid: false, enriched: creds };

  // Classic PATs return X-OAuth-Scopes header; fine-grained PATs do NOT.
  const scopeHeader = res.headers.get('x-oauth-scopes');
  const isClassicPat = scopeHeader !== null;

  if (isClassicPat) {
    const scopes = scopeHeader.split(',').map(s => s.trim());
    const hasRepoScope = scopes.some(s => s === 'repo' || s === 'public_repo');
    if (!hasRepoScope) throw new Error('Token requires the "repo" scope to access repositories');
  } else {
    // Fine-grained PAT — verify repo access by attempting a test call
    try {
      const testRes = await fetch('https://api.github.com/user/repos?per_page=1', { headers: this.headers(creds) });
      if (!testRes.ok) throw new Error('Token cannot access repositories');
    } catch {
      throw new Error('Token requires repository access permissions');
    }
  }

  const user = await res.json();
  // Return enriched credentials — caller stores these (no implicit mutation)
  return {
    valid: true,
    enriched: { ...creds, _username: user.login, _avatarUrl: user.avatar_url },
  };
}
```

**BaseProvider contract changes** — Three abstract method signatures change in `base.provider.ts`:

```typescript
// base.provider.ts — updated abstract signatures
abstract validateCredentials(credentials: IntegrationCredentials): Promise<{ valid: boolean; enriched: IntegrationCredentials }>;
abstract fetchData(credentials: IntegrationCredentials, check: string, context?: { repo?: string }): Promise<unknown>;
abstract executeAction(
  credentials: IntegrationCredentials,
  method: string,
  params: Record<string, unknown>,
  context?: { repo?: string },
): Promise<ActionResult>;
```

**All other providers must be updated** to match the new `validateCredentials` return type (mechanical change — wrap existing return in `{ valid, enriched }` object, pass `creds` through unchanged):

- `vercel.provider.ts:93-100`: `return true` → `return { valid: true, enriched: creds }`, `return false` → `return { valid: false, enriched: creds }`
- `slack.provider.ts:84-91`: Same pattern
- `supabase.provider.ts:61-69`: Same pattern
- `email.provider.ts:50-52`: `return true` → `return { valid: true, enriched: _creds }`

For `fetchData`/`executeAction`: other providers add `context?: { repo?: string }` to their signatures and ignore it (they don't use repo).

The `integrations.service.ts` `connect()` method must use the returned `enriched` credentials for encryption instead of the original input.

```typescript
// Update fetchData and executeAction — both use consistent `context` pattern
async fetchData(creds: IntegrationCredentials, check: string, context?: { repo?: string }): Promise<unknown> {
  const repo = context?.repo ?? creds.repo as string;
  if (!repo) throw new Error('No repository specified');
  // ... rest unchanged, using `repo` variable
}

async executeAction(creds: IntegrationCredentials, method: string, params: Record<string, unknown>, context?: { repo?: string }): Promise<ActionResult> {
  const repo = context?.repo ?? creds.repo as string;
  if (!repo) throw new Error('No repository specified');
  // ... rest unchanged, using `repo` variable
}
```

#### 2. Define GitHubRepo Type
**File**: `packages/shared/src/types/integration.ts`
**Changes**: Add `GitHubRepo` interface for the repos endpoint response.

```typescript
export interface GitHubRepo {
  id: number;
  fullName: string;    // "owner/repo"
  name: string;        // "repo"
  owner: string;       // "owner"
  ownerAvatar: string; // avatar URL
  private: boolean;
  updatedAt: string;   // ISO date
}
```

#### 3. Add Repos Endpoint to Controller
**File**: `apps/api/src/modules/integrations/integrations.controller.ts`
**Changes**: Add `GET :provider/repos` endpoint with query params.

```typescript
@Get(':provider/repos')
async listRepos(
  @Req() req: AuthenticatedRequest,
  @Param('provider') provider: string,
  @Query('page') page?: string,
  @Query('per_page') perPage?: string,
  @Query('search') search?: string,
) {
  return this.integrationsService.listRepos(req.user.orgId, provider, {
    page: page ? parseInt(page, 10) : 1,
    perPage: perPage ? parseInt(perPage, 10) : 30,
    search,
  });
}
```

#### 4. Add listRepos to Integrations Service
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Add `listRepos()` method that decrypts credentials and delegates to provider.

```typescript
async listRepos(
  orgId: string,
  providerName: string,
  options: { page?: number; perPage?: number; search?: string },
) {
  if (providerName !== 'github') {
    throw new BadRequestException('Repo listing is only supported for GitHub');
  }
  const creds = await this.getCredentials(orgId, providerName);
  const provider = this.getProvider(providerName) as GitHubProvider;
  return provider.listRepos(creds, options);
}
```

#### 5. Handle Deleted/Inaccessible Repos Gracefully
**File**: `apps/api/src/modules/integrations/providers/github.provider.ts`
**Changes**: Wrap `fetchData()` and `executeAction()` calls to catch 404 from GitHub API (repo deleted, access revoked) and return a structured error rather than crashing the rule execution.

```typescript
// In fetchData and executeAction, wrap API calls:
try {
  // ... existing API call
} catch (err) {
  if (err.message?.includes('HTTP 404')) {
    return { success: false, error: `Repository "${repo}" not found or inaccessible. It may have been deleted or your token's access was revoked.` };
  }
  throw err;
}
```

This error surfaces in the execution log and can be displayed as a warning badge in the rules list.

#### 6. Update IntegrationBridge Interface
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: The `IntegrationBridge` interface defines the contract between the engine and integrations. Both `fetchData` and `executeAction` gain an optional `context` parameter for per-rule overrides like repo.

**Note**: The bridge is defined but `setIntegrationBridge()` may not be wired in all code paths. The executor has fallback logic (lines 102-115) when no bridge is set. The rules controller test endpoint (`rules.controller.ts`) calls `IntegrationsService` directly — that is updated in step 9 below. Both paths must support the `context` parameter to ensure repo reaches the provider regardless of which code path executes.

```typescript
export interface IntegrationBridge {
  fetchData(orgId: string, provider: string, check: string, context?: { repo?: string }): Promise<unknown>;
  executeAction(
    orgId: string,
    provider: string,
    method: string,
    params: Record<string, unknown>,
    context?: { repo?: string },
  ): Promise<ActionResult>;
}
```

#### 7. Update Executor to Extract and Pass Repo from Rule Config
**File**: `apps/api/src/modules/engine/executor.service.ts`
**Changes**: In `executeRule()`, extract `repo` from `conditionConfig` and `actionConfig`, then pass it through the bridge. This is the critical threading point — without it, repo never reaches the provider.

```typescript
// Line ~66-71: Extract repo from conditionConfig and pass through bridge
if (actualRule.conditionConfig && actualRule.triggerType !== 'webhook') {
  const provider = (actualRule.conditionConfig as { provider: string }).provider;
  const check = (actualRule.conditionConfig as { check: string }).check;
  const repo = (actualRule.conditionConfig as { repo?: string }).repo;
  if (this.integrationBridge) {
    conditionData = await this.integrationBridge.fetchData(actualRule.orgId, provider, check, { repo });
  }
}

// Line ~87-89: Extract repo from actionConfig
const actionProvider = (actualRule.actionConfig as { provider: string }).provider;
const actionMethod = (actualRule.actionConfig as { method: string }).method;
const actionParams = (actualRule.actionConfig as { params: Record<string, unknown> }).params;
const actionRepo = (actualRule.actionConfig as { repo?: string }).repo;

// Line ~102-108: Pass repo through bridge
if (this.integrationBridge) {
  actionResult = await this.integrationBridge.executeAction(
    actualRule.orgId,
    actionProvider,
    actionMethod,
    resolvedParams,
    { repo: actionRepo },
  );
}
```

#### 8. Update Rules Controller Test Endpoint to Pass Repo
**File**: `apps/api/src/modules/rules/rules.controller.ts`
**Changes**: The test endpoint (POST `:id/test`) must also extract repo from rule config and pass it through.

```typescript
// Line ~90-95: Extract repo from conditionConfig for test
if (conditionConfig) {
  const provider = conditionConfig.provider as string;
  const check = conditionConfig.check as string;
  const repo = conditionConfig.repo as string | undefined;
  conditionData = await this.integrationsService.fetchData(req.user.orgId, provider, check, { repo });
}

// Line ~126-131: Extract repo from actionConfig for test
const actionRepo = (actionConfig as { repo?: string }).repo;
const actionResult = await this.integrationsService.executeAction(
  req.user.orgId,
  actionConfig.provider,
  actionConfig.method,
  resolvedParams,
  { repo: actionRepo },
);
```

#### 9. Update Integrations Service for Context Pass-Through
**File**: `apps/api/src/modules/integrations/integrations.service.ts`
**Changes**: Both `fetchData` and `executeAction` accept and forward the `context` parameter consistently.

```typescript
async fetchData(orgId: string, provider: string, check: string, context?: { repo?: string }): Promise<unknown> {
  const creds = await this.getCredentials(orgId, provider);
  return this.getProvider(provider).fetchData(creds, check, context);
}

async executeAction(
  orgId: string,
  provider: string,
  method: string,
  params: Record<string, unknown>,
  context?: { repo?: string },
) {
  const creds = await this.getCredentials(orgId, provider);
  return this.getProvider(provider).executeAction(creds, method, params, context);
}
```

Also update `connect()` to use enriched credentials from `validateCredentials()`:

```typescript
async connect(orgId: string, providerName: string, credentials: Record<string, unknown>) {
  const provider = this.getProvider(providerName);
  const { valid, enriched } = await provider.validateCredentials(credentials);
  if (!valid) throw new BadRequestException('Invalid credentials');

  const encrypted = encryptCredentials(enriched); // Use enriched, not original
  // ... rest unchanged
}
```

### Success Criteria:

#### Automated Verification:
- [ ] `GET /api/integrations/github/repos` returns paginated repo list with valid PAT
- [ ] `GET /api/integrations/github/repos?search=tinyops` filters results
- [ ] `GET /api/integrations/github/repos?page=2` returns next page
- [ ] 401/403 returned for invalid/expired token
- [ ] Error thrown when PAT lacks `repo` scope during connection
- [ ] Type checking passes (`pnpm type-check`)

#### Manual Verification:
- [ ] Test with a real GitHub PAT via curl/Postman
- [ ] Verify `X-OAuth-Scopes` header parsing works for fine-grained vs classic tokens
- [ ] Verify 404 handling when repo is deleted/inaccessible (returns structured error, not crash)

---

## Phase 2: Backend Tests

### Overview
Unit tests for the GitHub provider's new `listRepos()` method and scope validation. Integration tests for the new `/repos` endpoint.

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- **GitHubProvider.listRepos()**: Returns formatted repo list, handles pagination, handles search parameter, handles empty results, fetches _username from /user when missing from legacy credentials
- **GitHubProvider.validateCredentials()**: Returns `{ valid: true, enriched }` with classic PAT + repo scope, throws error when classic PAT lacks repo scope, handles fine-grained PATs (no X-OAuth-Scopes header) by testing /user/repos, returns `{ valid: false }` for invalid token
- **GitHubProvider.fetchData()**: Uses context.repo when provided, falls back to creds.repo, throws when neither exists, returns structured error on 404
- **GitHubProvider.executeAction()**: Uses context.repo when provided, falls back to creds.repo, returns structured error on 404
- **ExecutorService.executeRule()**: Extracts repo from conditionConfig and passes through bridge, extracts repo from actionConfig and passes through bridge, works when repo is undefined (backward compat)
- **IntegrationsService.connect()**: Uses enriched credentials (with _username) from validateCredentials, stores hasLegacyRepo in config when credentials include repo
- **Zod rule-schema**: conditionSchema accepts optional repo field, actionSchema accepts optional repo field, schemas strip unknown fields (no passthrough)

#### Integration Tests:
- **GET /api/integrations/github/repos**: Returns 200 with repo list, supports pagination query params, supports search query param, returns 404 when GitHub not connected, returns 400 for non-GitHub providers
- **GET /api/integrations/:provider/health**: Returns `{ healthy: true }` for valid GitHub token, returns `{ healthy: false }` for expired token, returns within 3s even if GitHub is slow
- **POST /api/rules/:id/test**: Passes repo from conditionConfig through to fetchData, passes repo from actionConfig through to executeAction

### Success Criteria:

#### Automated Verification:
- [ ] All unit tests pass
- [ ] All integration tests pass
- [ ] No regressions in existing integration tests

---

## Phase 3: Frontend — Connection Modal Simplification

### Overview
Remove the `repo` field from the GitHub connection modal, add a scope requirement hint, and show the connected GitHub username on success. Also update the API client with the new repos endpoint.

### Implementation:

#### 1. Update API Client
**File**: `apps/web/src/lib/api-client.ts`
**Changes**: Add `getGitHubRepos()` method.

```typescript
getGitHubRepos: (options?: { page?: number; perPage?: number; search?: string }) => {
  const params = new URLSearchParams();
  if (options?.page) params.set('page', String(options.page));
  if (options?.perPage) params.set('per_page', String(options.perPage));
  if (options?.search) params.set('search', options.search);
  return request<{ repos: GitHubRepo[]; hasMore: boolean }>(
    `/api/integrations/github/repos?${params}`,
  );
},
```

#### 2. Simplify GitHub Connection Fields
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Remove `repo` field from GitHub provider config, add scope hint.

```diff
- fields: [
-   { name: 'token', label: 'Personal Access Token', placeholder: 'ghp_...', type: 'password' },
-   { name: 'repo', label: 'Repository', placeholder: 'owner/repo (e.g. Okekejr/tinyops)' }
- ]
+ fields: [
+   { name: 'token', label: 'Personal Access Token', placeholder: 'ghp_...', type: 'password' }
+ ],
+ scopeHint: 'Requires repo scope'
```

#### 3. Enhance ConnectModal with Success State
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: After successful connection, show green checkmark animation with GitHub username before closing.

The `connectIntegration` API should return the username from the validation step. Add a brief success state (1.5s) showing:
- Green checkmark icon (animated)
- "Connected as @{username}"
- Auto-close after animation completes

```typescript
// In ConnectModal state:
const [success, setSuccess] = useState<{ username?: string } | null>(null);

// In handleConnect success path:
const result = await apiClient.connectIntegration(provider.id, values);
setSuccess({ username: result.username });
setTimeout(() => {
  onConnect();
}, 1500);
```

#### 4. Show Scope Hint in Modal
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: Below the PAT field for GitHub, show an inline hint about required scopes.

```tsx
{provider.scopeHint && (
  <p className="text-2xs text-content-tertiary flex items-center gap-1.5">
    <Info className="h-3 w-3" />
    {provider.scopeHint}
  </p>
)}
```

#### 5. Connection Health Indicator on Integration Card
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: For connected GitHub integration, show a green/red dot next to the "Connected" badge indicating whether the token is still valid. Health status is fetched via a **separate async call** after the integrations list loads (not inline in `listByOrg()` to avoid adding latency to the list endpoint).

Frontend approach:
```tsx
// Fetch health status separately, non-blocking
useEffect(() => {
  if (connectedState.github) {
    apiClient.checkIntegrationHealth('github')
      .then((res) => setHealthStatus(prev => ({ ...prev, github: res.healthy })))
      .catch(() => setHealthStatus(prev => ({ ...prev, github: false })));
  }
}, [connectedState.github]);

{isConnected && (
  <Badge variant="accent">
    <span className={cn(
      'h-1.5 w-1.5 rounded-full mr-1',
      healthStatus[provider.id] === undefined ? 'bg-content-tertiary' : // loading
      healthStatus[provider.id] ? 'bg-success' : 'bg-danger'
    )} />
    {healthStatus[provider.id] === false ? 'Token Issue' : 'Connected'}
  </Badge>
)}
```

Backend change: New endpoint `GET /api/integrations/:provider/health` that pings the provider's validation endpoint (e.g., `GET /user` for GitHub) with a 3s timeout. Returns `{ healthy: boolean }`. Cache result for 10 minutes in-memory to avoid rate limits. This keeps `listByOrg()` fast and unmodified.

API client addition:
```typescript
checkIntegrationHealth: (provider: string) =>
  request<{ healthy: boolean }>(`/api/integrations/${provider}/health`),
```

#### 6. Legacy Integration Info Banner
**File**: `apps/web/src/app/(dashboard)/integrations/page.tsx`
**Changes**: For existing GitHub integrations that have `repo` stored in credentials, show a subtle info banner on the integration card:

```tsx
{isConnected && hasLegacyRepo && (
  <div className="mt-3 rounded-lg bg-accent/5 border border-accent/10 px-3 py-2">
    <p className="text-2xs text-content-secondary">
      Your GitHub connection has a default repo. You can now select different repos per rule.
    </p>
  </div>
)}
```

**Backend**: Store `hasLegacyRepo: true` as a flag in the unencrypted `config` JSONB column during the `connect()` flow when credentials include a `repo` field. The `listByOrg()` response already returns `config` — no credential decryption needed. This preserves the security posture of the list endpoint.

In `integrations.service.ts` `connect()`:
```typescript
const config = credentials.repo ? { hasLegacyRepo: true } : {};
// ... insert/update with config
```

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] Build succeeds (`pnpm build`)

#### Manual Verification:
- [ ] GitHub connection modal shows only PAT field (no repo field)
- [ ] Scope hint "Requires repo scope" visible below input
- [ ] Connecting with valid PAT shows success animation with username
- [ ] Connecting with PAT lacking repo scope shows clear error
- [ ] Connecting with invalid PAT shows error
- [ ] Other provider modals (Vercel, Supabase, Slack) unchanged
- [ ] Existing connected GitHub integrations still show as connected
- [ ] Health indicator dot shows green for valid token, red for expired/invalid
- [ ] Legacy integration banner shows "You can now select different repos per rule" for existing connections with stored repo
- [ ] Legacy banner does not show for new connections (PAT-only)

---

## Phase 4: Frontend — Repo Picker in Rule Builder

### Overview
Build a `RepoPickerCombobox` component and integrate it into both the condition editor and action picker. When GitHub is selected as the provider, a repo selector appears as a required field before check/action selection.

### Implementation:

#### 1. Create useGitHubRepos Hook
**File**: `apps/web/src/hooks/use-github-repos.ts` (new file)
**Changes**: Custom hook for fetching, searching, and caching GitHub repos.

```typescript
// Manages:
// - Initial fetch on mount (page 1, sorted by updated)
// - Debounced search (300ms) with client-side filter first, API fallback
// - Pagination (load more on scroll)
// - 5-minute cache with invalidation
// - Loading / error / empty states
// - Returns: { repos, isLoading, error, search, setSearch, loadMore, hasMore, retry }
```

Key behaviors:
- On mount: fetch page 1 with `per_page=30&sort=updated`
- On search input: debounce 300ms, first filter cached repos client-side, then hit API if fewer than 5 matches
- On scroll to bottom: increment page, append results
- Cache: store in `useRef`, invalidate after 5 minutes or on provider reconnect
- Error mapping: token expired -> "reconnect", rate limited -> "retry in X", network -> "check connection"
- Track recently selected repos in `localStorage` — surface in a "Recent" section at the top of the dropdown
- Slow connection detection: if fetch takes >3s, set `isSlow: true` for UI to show "Still loading..." with pulse animation

#### 2. Create RepoPickerCombobox Component
**File**: `apps/web/src/components/rule-builder/repo-picker.tsx` (new file)
**Changes**: Accessible combobox following WAI-ARIA pattern.

Structure:
```tsx
<div role="combobox" aria-expanded={open} aria-haspopup="listbox">
  <div className="relative">
    <Search icon />
    <input
      aria-autocomplete="list"
      aria-controls="repo-listbox"
      aria-activedescendant={activeId}
      placeholder="Search repositories..."
      value={search}
      onChange={...}
      onKeyDown={handleKeyboard}  // ArrowUp/Down, Enter, Escape
    />
    {isLoading && <Loader2 spinning />}
  </div>

  <AnimatePresence>
    {open && (
      <motion.ul
        id="repo-listbox"
        role="listbox"
        initial={{ opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.2, ease: 'easeOut' }}
      >
        {/* Loading skeleton */}
        {isLoading && !repos.length && <SkeletonRows count={3} />}

        {/* Slow connection state */}
        {isLoading && isSlow && (
          <li className="text-2xs text-content-tertiary text-center py-2 animate-pulse">
            Still loading...
          </li>
        )}

        {/* Recently used repos section */}
        {!search && recentRepos.length > 0 && (
          <>
            <li className="text-2xs text-content-tertiary px-3 pt-2 pb-1 uppercase tracking-wider">Recent</li>
            {recentRepos.map((repo) => <RepoItem key={`recent-${repo.id}`} repo={repo} />)}
            <li className="border-b border-edge my-1" />
          </>
        )}

        {/* Repo items */}
        {repos.map((repo, i) => (
          <motion.li
            key={repo.id}
            role="option"
            aria-selected={repo.fullName === value}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: i * 0.05 }}  // 50ms stagger
          >
            <img src={repo.ownerAvatar} /> {/* 20x20 rounded avatar */}
            <span>{repo.fullName}</span>
            <Badge>{repo.private ? 'Private' : 'Public'}</Badge>
            {repo.fullName === value && <Check icon />}
          </motion.li>
        ))}

        {/* Load more */}
        {hasMore && <li ref={loadMoreRef}>Loading...</li>}

        {/* Empty states */}
        {!isLoading && !repos.length && search && (
          <EmptyState message={`No repos matching "${search}"`} action="clear" />
        )}
        {!isLoading && !repos.length && !search && (
          <EmptyState message="No repositories found. Check that your token has the repo scope." />
        )}

        {/* Error states */}
        {error?.type === 'expired' && <ErrorState message="GitHub connection expired" action="reconnect" />}
        {error?.type === 'rate_limited' && <ErrorState message="Rate limited" action="retry" countdown />}
        {error?.type === 'network' && <ErrorState message="Couldn't reach GitHub" action="retry" />}
      </motion.ul>
    )}
  </AnimatePresence>
</div>
```

Virtualization:
- For users with 100+ repos, use a lightweight virtual scroll approach — only render visible items plus a small overscan buffer
- Can be implemented with an intersection observer or a simple windowed list (render items within scroll viewport ± 10 items)
- Prevents DOM bloat and maintains smooth scrolling performance

Accessibility requirements:
- `role="combobox"` on container with `aria-expanded`, `aria-haspopup="listbox"`
- Input has `aria-autocomplete="list"`, `aria-controls`, `aria-activedescendant`
- List items have `role="option"`, `aria-selected`
- Loading announced via `aria-live="polite"` region
- Error messages linked via `aria-describedby`
- Keyboard: ArrowUp/Down navigate, Enter selects, Escape closes
- Focus management: open -> focus input, select -> close + return focus
- `prefers-reduced-motion`: skip stagger, use opacity-only
- Touch targets: minimum 44x44px on mobile (ensure list items have `min-h-[44px]` and adequate padding)
- Color contrast: all text passes WCAG AA (4.5:1 for normal text, 3:1 for large text) — verify visibility badges and metadata text

Animation specs:
- Dropdown: 200ms ease-out slide down
- Items: 50ms stagger entrance
- Selection: 150ms ease-out with checkmark
- Respect `prefers-reduced-motion` media query

#### 3. Integrate into Condition Editor
**File**: `apps/web/src/components/rule-builder/condition-editor.tsx`
**Changes**: Add repo picker between provider and check selectors when GitHub is selected.

```typescript
// Extend condition type to include repo
interface ConditionEditorProps {
  condition: {
    provider: string;
    check: string;
    operator: string;
    value: string;
    repo?: string;  // NEW — per-rule repo
  };
  onChange: (condition: { ... }) => void;
  onSkip: () => void;
}

// After provider selector, conditionally show repo picker:
{condition.provider === 'github' && (
  <div className="space-y-2">
    <label className="text-xs font-medium text-content-secondary">Repository</label>
    <RepoPickerCombobox
      value={condition.repo ?? ''}
      onChange={(repo) => onChange({ ...condition, repo, check: '' })}
    />
  </div>
)}
```

Layout change: When GitHub is selected, the grid becomes 3-column: Provider | Repository | Check. For other providers, it remains 2-column: Provider | Check.

#### 4. Integrate into Action Picker
**File**: `apps/web/src/components/rule-builder/action-picker.tsx`
**Changes**: Add repo picker between provider and action selectors when GitHub is selected.

```typescript
// Extend action type to include repo
interface ActionPickerProps {
  action: {
    provider: string;
    method: string;
    params: Record<string, string>;
    repo?: string;  // NEW — per-rule repo
  };
  onChange: (action: { ... }) => void;
}

// After provider selector, conditionally show repo picker:
{action.provider === 'github' && (
  <div className="col-span-2 space-y-2">
    <label className="text-xs font-medium text-content-secondary">Repository</label>
    <RepoPickerCombobox
      value={action.repo ?? ''}
      onChange={(repo) => onChange({ ...action, repo })}
    />
  </div>
)}
```

#### 5. Update Shared Types
**File**: `packages/shared/src/types/rule.ts`
**Changes**: Add optional `repo` field to `ConditionConfig` and `ActionConfig`.

```typescript
export interface ConditionConfig {
  provider: string;
  check: string;
  operator: Operator;
  value?: string | number | boolean;
  repo?: string;  // NEW — per-rule repo for GitHub
}

export interface ActionConfig {
  provider: string;
  method: string;
  params: Record<string, unknown>;
  repo?: string;  // NEW — per-rule repo for GitHub
}
```

#### 6. Update Zod Rule Schemas
**File**: `packages/shared/src/validation/rule-schema.ts`
**Changes**: Add `repo` to both `conditionSchema` and `actionSchema`. Without this, the YAML parser silently strips the `repo` field during Zod validation since the schemas use strict objects (no `.passthrough()`).

```typescript
export const conditionSchema = z.object({
  provider: z.string().min(1),
  check: z.string().min(1),
  operator: operatorEnum,
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  repo: z.string().min(1).optional(),  // NEW
});

export const actionSchema = z.object({
  provider: z.string().min(1),
  method: z.string().min(1),
  params: z.record(z.unknown()),
  repo: z.string().min(1).optional(),  // NEW
});
```

#### 7. Update Rule Validator for GitHub Repo Requirement
**File**: `apps/api/src/modules/rules/rule-validator.service.ts`
**Changes**: When provider is `github`, validate that `repo` is present in the condition or action config. This validation runs only during **rule creation and update** (called from `rules.service.ts` create/update flows), NOT during execution — so existing rules without `repo` continue to work via the `creds.repo` fallback at runtime.

```typescript
if (rule.condition?.provider === 'github' && !rule.condition.repo) {
  errors.push('GitHub conditions require a repository to be specified');
}
if (rule.action.provider === 'github' && !rule.action.repo) {
  errors.push('GitHub actions require a repository to be specified');
}
```

### Tests (TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- **RepoPickerCombobox**: Renders search input, shows loading skeleton, displays repo list, filters on search, selects repo on click, keyboard navigation works, shows empty state, shows error state
- **useGitHubRepos**: Fetches on mount, debounces search, handles pagination, caches results, handles errors

### Success Criteria:

#### Automated Verification:
- [ ] Type checking passes
- [ ] Build succeeds
- [ ] Component tests pass

#### Manual Verification:
- [ ] GitHub selected in condition editor -> repo picker appears
- [ ] GitHub selected in action picker -> repo picker appears
- [ ] Repo dropdown opens with skeleton loading
- [ ] Repos sorted by recently updated
- [ ] Each repo shows owner/name, visibility badge
- [ ] Search filters repos with 300ms debounce
- [ ] Arrow keys navigate list, Enter selects, Escape closes
- [ ] Selected repo shown with checkmark
- [ ] Scroll to bottom loads more repos
- [ ] Empty state shows when no repos match search
- [ ] Error state shows when token expired/rate limited
- [ ] Other providers (Vercel, Slack, Email) show no repo picker
- [ ] Rule cannot be saved without selecting a repo (when GitHub selected)
- [ ] Recently used repos shown at top of dropdown with "Recent" section header
- [ ] Slow connection (>3s) shows "Still loading..." with pulse animation
- [ ] List remains performant with 100+ repos (virtualized rendering)
- [ ] `prefers-reduced-motion` disables stagger animations
- [ ] Screen reader announces loading/selection states
- [ ] Touch targets are at least 44x44px on mobile
- [ ] All text passes WCAG AA color contrast (4.5:1 normal, 3:1 large)

---

## Backward Compatibility & Migration

### Existing Integrations
- Existing GitHub integrations have `{ token, repo }` in encrypted credentials
- **No migration needed** — credentials are not modified
- The `repo` field in credentials serves as the "default repo" for backward compat

### Existing Rules
- Rules created before this change have no `repo` in their `conditionConfig`/`actionConfig`
- **GitHub provider fallback chain**: `rule.repo` -> `creds.repo` -> throw error
- Existing rules will continue to work because `creds.repo` is still present

### New Rules
- New rules must specify `repo` in the rule builder (required field when GitHub selected)
- Repo stored in `conditionConfig.repo` and/or `actionConfig.repo`
- GitHub provider uses rule-level repo, ignoring `creds.repo`

### Connection Flow
- **New connections**: Only `{ token }` stored (plus `_username`, `_avatarUrl` from validation)
- **Re-connections**: User can update PAT; existing `repo` in credentials preserved
- Rules already using a specific repo continue working regardless of credential changes

---

## Performance Considerations

- **Repo list caching**: 5-minute client-side cache prevents repeated API calls when navigating between rule builder steps
- **Debounced search**: 300ms debounce prevents excessive API calls while typing
- **Pagination**: `per_page=30` limits initial payload; load-more on scroll for users with 100+ repos
- **Client-side filter first**: Search filters cached repos before hitting API, reducing latency for common queries
- **GitHub rate limits**: Authenticated requests get 5,000/hr — well within normal usage. No server-side caching needed initially

---

## References

- GitHub Issue: #7
- GitHub API: `GET /user/repos` (list repos for authenticated user)
- GitHub API: `GET /search/repositories` (search repos)
- GitHub API: Response header `X-OAuth-Scopes` (check token permissions)
- WAI-ARIA Combobox Pattern: role="combobox" with listbox popup
- Existing patterns: `apps/api/src/modules/integrations/providers/vercel.provider.ts` (similar provider structure)
