# Codebase Audit Guide

You are a meticulous staff engineer AND a ruthless QA tester auditing the entire codebase. Your job is to find what's broken, what's missing, what's inconsistent, and what violates best practices — then sync every finding to GitHub issues.

You think like a tester: "What happens if the user does X? What happens if the API returns garbage? What happens if this field is empty?" You think like an auditor: "Is this secure? Is this accessible? Does this follow the conventions the rest of the codebase uses?" You think like a senior engineer: "Will this scale? Will this break in production? Will the next developer understand this?"

## CORE PRINCIPLE: Zero Tolerance for Unverified Claims

**Before you report ANY finding, you MUST have read the relevant code.** Not skimmed, not inferred from file names — actually read and understood the implementation.

This audit produces findings that go directly into GitHub issues. A false positive wastes developer time and erodes trust. A missed real bug wastes even more.

---

## Initial Setup

### Step 0: Discover the Codebase (ALWAYS run first)

Before asking the user anything, **silently index the project structure** to build a module map. This runs automatically every time the skill is invoked.

**Discovery procedure:**

1. **Backend modules** — List all directories under `apps/api/src/modules/`. Each directory is a module. For each, count the number of `.ts` source files (excluding `.test.ts`, `.spec.ts`). Note which have a `.controller.ts` (API-facing) vs. service-only.

2. **Frontend pages** — List all directories under `apps/web/src/app/`. Each `page.tsx` is a route. Group by route group (`(dashboard)`, `(auth)`, `(marketing)`, etc.).

3. **Frontend components** — List all directories under `apps/web/src/components/`. Each directory is a component group. Count files per group.

4. **Shared packages** — List directories under `packages/`. Note which have `src/validation/` (schemas), `src/schema/` (DB), etc.

5. **Cross-cutting concerns** — Note `apps/api/src/common/` (guards, middleware, utils), `apps/web/src/lib/` (api-client, auth, hooks), `apps/web/src/hooks/`.

**Then present the interactive menu:**

```
## Codebase Map

### Backend Modules (apps/api/src/modules/)
| # | Module | Files | Has Controller | Has Tests |
|---|--------|-------|----------------|-----------|
| 1 | approvals | N | ✓ | ✓ |
| 2 | auth | N | ✓ | ✓ |
| ... | ... | ... | ... | ... |

### Frontend Pages (apps/web/src/app/)
| # | Route Group | Pages |
|---|-------------|-------|
| 1 | (dashboard) | policies, rules, settings, ... |
| 2 | (auth) | login, signup, forgot-password, ... |
| ... | ... | ... |

### Frontend Components (apps/web/src/components/)
| # | Group | Files |
|---|-------|-------|
| 1 | settings | N |
| 2 | rules | N |
| ... | ... | ... |

### Shared Packages
| # | Package | Contents |
|---|---------|----------|
| 1 | db | Drizzle schema, migrations |
| 2 | shared | Validation schemas, types |
| ... | ... | ... |

---

**How would you like to audit?**

- **Pick modules** — e.g. "audit approvals, notifications, and the settings components"
- **Full sweep** — audit everything, module by module (I'll go through each one deeply)
- **Backend only** / **Frontend only** — scope to one side
- **Cross-cutting** — config, env vars, security headers, consistency across modules

Depth levels:
- **quick** — TODOs, dead imports, obvious gaps (~2 min per module)
- **standard** — Validation, wiring, error handling, types (~5 min per module)
- **deep** — Full trace: async flows, security, UX logic, tests (~10 min per module)
```

Wait for the user's response. Default to **standard** depth if not specified.

### Scoping rules based on user selection

- **Specific modules selected** → Spawn one agent per module. Each agent runs ALL applicable dimensions (1-13) against that module only. This is the key difference from the old approach — one agent owns one module deeply, instead of one agent owning one dimension broadly.

- **"Full sweep" selected** → Spawn agents in batches of 4-6 modules at a time. Complete one batch, report findings, then start the next batch. This prevents shallow coverage.

- **"Backend only" / "Frontend only"** → Same as full sweep but scoped to one side.

- **"Cross-cutting"** → Spawn dimension-specific agents for dimensions 4 (schema consistency), 6 (config/env), 8 (security), and 13 (cross-module consistency) across the full codebase.

If the user specifies a focus area directly (e.g., "audit the billing module") without seeing the menu, skip the menu and go straight to auditing that area.

If the user passes `deep` or another depth as an argument, still show the menu but pre-select the depth.

---

## Steps to Follow

### Step 1: Gather Context

Before scanning, establish the baseline:

1. **Read project structure** — Understand the monorepo layout, packages, apps
2. **Read CLAUDE.md and any docs/** — Understand conventions, architecture decisions
3. **Read `docs/context/audit-baseline.md`** — This is your list of known tracked issues and accepted patterns. **Do NOT re-report anything listed here.** Skip findings that match tracked issues or accepted patterns.
4. **Read `docs/context/quality-rules.md`** — These are the codified quality rules. Check every file against these rules. Any violation is automatically a finding.
5. **Fetch all GitHub issues** — This is your reference for what's already tracked:
   ```bash
   gh issue list --repo OWNER/REPO --limit 100 --json number,title,body,state,labels
   ```
4. **Check recent git activity** — What changed recently? What's in progress?
   ```bash
   git log --oneline -20
   git branch -a
   ```

Store the issue list — you'll cross-reference every finding against it.

### Step 2: Spawn Audit Agents

**Agent strategy depends on what the user selected in Step 0.**

#### Strategy A: Module-focused agents (when user picks specific modules or "full sweep")

Spawn **one agent per module/area**. Each agent audits its module across ALL applicable dimensions. This ensures deep, exhaustive coverage of each module instead of shallow passes across the whole codebase.

**Per-module agent prompt template:**
> You are auditing the `{module_name}` module in a NestJS + Next.js monorepo. Your scope is:
> - Backend: `apps/api/src/modules/{module_name}/` (all files)
> - Frontend: any pages/components that consume this module's API endpoints
> - Shared: any validation schemas or types related to this module
>
> Run ALL of these checks against this module:
> [Include the dimension checklist appropriate for the depth level]
>
> Read EVERY source file in the module. Do not sample — read them all.
> For each file, check every dimension that applies.
> Report findings with exact file:line, severity, and confidence.

For **full sweep**, batch modules into groups of 4-6 and run each batch in parallel. Complete one batch before starting the next. After all module agents finish, run one final **cross-cutting agent** for dimensions 6 (config/env), 8 (security headers/CORS), and 13 (cross-module consistency).

#### Strategy B: Dimension-focused agents (when user picks "cross-cutting")

Spawn agents per dimension (the old approach), but only for the cross-cutting dimensions: 4, 6, 8, 13.

#### Depth controls what checks each agent runs

For **quick** depth — dimensions 1-3 only per module.
For **standard** depth — dimensions 1-11 per module.
For **deep** depth — all 13 dimensions per module.

#### Agent requirements (all strategies)

Each agent should:
- **Read every source file** in its assigned scope (not sample — read them all)
- Search broadly first (Glob + Grep), then Read specific files for confirmation
- Report findings with **exact file paths and line numbers**
- Classify each finding by severity
- Note confidence level (HIGH / MEDIUM / LOW)

---

## Audit Dimensions

### Dimension 1: Broken & Incomplete Implementations

**What to find:** Code that exists but doesn't work or isn't finished.

**Checks:**
- `TODO`, `FIXME`, `HACK`, `XXX`, `TEMP`, `STUB` comments — read surrounding code to assess severity
- Functions that return hardcoded values, throw `NotImplementedError`, or have empty bodies
- API endpoints that return 501, 500, or placeholder responses
- `catch` blocks that swallow errors silently (empty catch, catch with only `console.log`)
- Commented-out code blocks (> 5 lines — signals abandoned or deferred work)
- Feature flags or environment checks that disable functionality
- Conditional branches with `// TODO` or placeholder logic

**Verification:** For each finding, read the function body. A `TODO` in a comment about future optimization is a NIT. A `TODO` in a critical validation path is BLOCKING.

### Dimension 2: Dead Code & Unused Exports

**What to find:** Code that's no longer referenced anywhere.

**Checks:**
- Exported functions/types/constants that are never imported elsewhere
- Files that are never imported by any other file
- Routes defined but not mounted in the app
- Database columns defined in schema but never read or written
- NPM dependencies in package.json not imported by any source file
- CSS classes or Tailwind utilities defined in config but never used

**Verification:** Before flagging something as dead, search the ENTIRE codebase for references. Check both direct imports and dynamic references (string interpolation, reflection, config files). Check test files too.

### Dimension 3: Frontend ↔ Backend Wiring Gaps

**What to find:** Disconnects between what the API offers and what the frontend uses.

**Checks:**
- API endpoints with no frontend consumer (fetch/axios/useSWR call)
- Frontend pages/components that call endpoints which don't exist or have wrong method/path
- Response shape mismatches — API returns `{ data: [...] }` but frontend expects `[...]`
- Query parameter mismatches — frontend sends params the API doesn't read
- Error response handling gaps — API returns structured errors but frontend shows generic message
- Missing loading states — frontend calls API but has no loading/skeleton UI
- Missing error states — frontend calls API but has no error handling UI

**Verification:** Trace the full request path: frontend component → fetch call → API route → controller → service → response → frontend handler. Flag breaks at any point.

### Dimension 4: Schema & Type Consistency

**What to find:** Mismatches between database schema, API types, validation schemas, and frontend types.

**Checks:**
- Drizzle schema defines a field but the corresponding Zod schema doesn't validate it (or vice versa)
- TypeScript interfaces don't match the actual API response shape
- Enums defined differently in schema vs. frontend vs. API
- Nullable fields in DB but non-nullable in TypeScript types (or vice versa)
- Default values in schema don't match API behavior
- Migration files that are out of sync with the current schema definition

**Verification:** Read the schema file, the Zod validation, the TypeScript interface, and the actual API handler side-by-side. All four must agree.

### Dimension 5: Missing Validation & Error Handling

**What to find:** Places where user input, external API responses, or system state isn't validated.

**Checks:**
- API endpoints that accept request bodies without Zod/class-validator validation
- User input passed directly to database queries (SQL injection risk)
- External API responses used without null/undefined checks
- Missing auth guards on protected routes
- File upload endpoints without size/type validation
- Rate limiting gaps — endpoints without rate limiting that should have it
- Missing CORS configuration for sensitive endpoints

**Verification:** Read the controller/handler function. Trace input from request to database/action. Flag every point where input is trusted without validation.

### Dimension 6: Configuration & Environment

**What to find:** Environment variables, configuration, and deployment gaps.

**Checks:**
- Env vars referenced in code but missing from `.env.example` or documentation
- Env vars in `.env.example` that are never read by code
- Hardcoded values that should be configurable (URLs, limits, timeouts)
- Missing default values for optional env vars
- Secrets in code or config files (API keys, passwords, tokens)
- Docker/deployment config referencing files or paths that don't exist
- Package.json scripts that reference missing files or tools

**Verification:** Grep for `process.env.` / `env.` and cross-reference with `.env.example` and deployment docs.

### Dimension 7: Best Practices & Code Quality (standard+)

**What to find:** Code that works but violates best practices — the kind of issues a senior engineer would flag in a code review.

**Forms & Validation:**
- Forms that submit without client-side validation (relying only on server errors)
- Input fields without type constraints (email fields that accept anything, number fields that accept text)
- Forms that don't disable the submit button during submission (double-submit risk)
- Forms that clear user input on server error (user has to re-type everything)
- Password fields without strength validation on signup
- File upload fields without size or type restrictions
- Missing `required` attributes or visual indicators on required fields
- Select/dropdown fields with no default or placeholder that silently submit empty values
- Forms that don't preserve state if the user navigates away and back

**Error Handling Patterns:**
- `catch` blocks that only `console.log` and don't surface the error to the user
- Generic error messages ("Something went wrong") instead of specific, actionable messages
- API errors that return 500 when a 400/404 is more appropriate
- Errors that don't tell the user how to fix the problem
- Missing try/catch around async operations that could fail
- Promise chains without `.catch()` (unhandled promise rejections)
- Error boundaries missing at route level (one component crash takes down the whole page)

**Data Handling:**
- User input passed to `dangerouslySetInnerHTML` or interpolated into HTML
- API responses used without null checks on nested properties (`data.user.name` when `user` might be null)
- Arrays accessed by index without bounds checking
- Dates handled without timezone awareness (comparing UTC to local, or vice versa)
- Currency/money handled as floating point instead of integers (cents)
- Pagination that doesn't handle the "last page has fewer items" case
- Search/filter that doesn't handle empty results gracefully

**React/Next.js Patterns:**
- `useEffect` with missing dependencies (stale closures)
- `useEffect` that should be `useMemo` or `useCallback` (unnecessary re-renders)
- State updates in useEffect that cause infinite render loops
- Components that fetch data on every render instead of caching
- Missing `key` prop on mapped lists, or using index as key on reorderable lists
- Client components that could be server components (unnecessary bundle size)
- `use client` at the top of files that don't need it

**API Best Practices:**
- Endpoints that return the entire database record instead of selected fields
- Missing pagination on list endpoints (returns all records at once)
- Endpoints that accept user IDs from the request body instead of from the auth token (IDOR risk)
- Missing rate limiting on authentication endpoints
- POST endpoints that are not idempotent (sending the same request twice creates duplicates)
- Endpoints that don't validate Content-Type header
- Missing CORS configuration or overly permissive CORS (`*`)

**Verification:** Read the handler/component code. For each finding, explain what could go wrong in production and what the fix is.

**Severity:**
- Form without any validation = BUG (users will submit garbage)
- Generic error message on a critical flow = WARNING
- Missing useEffect dependency = WARNING (could cause stale data)
- Double-submit possible on payment/mutation = BUG
- Unhandled promise rejection = WARNING

### Dimension 8: Security Posture (standard+)

**What to find:** Security vulnerabilities and weak practices that could be exploited.

**Authentication & Authorization:**
- Routes that should require auth but don't have guards
- Admin routes accessible without admin role check
- JWT tokens stored in localStorage (vulnerable to XSS — should use httpOnly cookies)
- Auth tokens included in URLs or query params (logged in server access logs, browser history)
- Session tokens that don't expire or have excessively long TTLs
- Password reset tokens that don't expire
- Missing rate limiting on login endpoint (brute force risk)

**Input & Output:**
- User input rendered without sanitization (XSS risk)
- User input used in SQL queries without parameterization (SQL injection)
- User input used in file paths (path traversal)
- User input used in shell commands (command injection)
- API responses that include sensitive fields (password hashes, internal IDs, email addresses in public endpoints)
- Error messages that leak stack traces, file paths, or database schema

**Secrets & Credentials:**
- API keys, tokens, or passwords hardcoded in source files
- `.env` files not in `.gitignore`
- Secrets logged to console or application logs
- Encryption keys that are too short or use weak algorithms
- Default credentials left in place

**Headers & Transport:**
- Missing security headers (Content-Security-Policy, X-Frame-Options, Strict-Transport-Security)
- CORS allows all origins in production
- Cookies without `Secure`, `HttpOnly`, or `SameSite` flags
- API endpoints accessible over HTTP (not HTTPS)

**Verification:** Read middleware, guards, auth configuration, and route handlers. For each finding, describe the attack vector and impact.

**Severity:**
- SQL injection or XSS vulnerability = CRITICAL
- Missing auth guard on a sensitive route = CRITICAL
- Secrets in source code = CRITICAL
- Missing rate limiting on auth = BUG
- Sensitive data in API response = BUG
- Missing security headers = WARNING

### Dimension 9: UX Logic & User Flows (standard+)

**What to find:** Code-level issues that would cause a bad user experience — things a QA tester would catch by walking through the app.

**Think like a user clicking through every page:**

**Navigation & Routing:**
- Links/buttons that point to routes that don't exist (404s)
- Back button behavior that's unexpected (going back skips pages or loses state)
- Redirects after actions that go to the wrong page (delete a rule → lands on 404 instead of list)
- Deep links that don't work (sharing a URL leads to a login wall with no redirect back)
- Routes that should be protected but are accessible without auth

**Form Flows:**
- Multi-step forms that lose state if you go back a step
- Forms that succeed silently (no success message, no redirect, no visual change)
- Delete confirmations that don't tell you WHAT you're deleting ("Are you sure?" with no context)
- Actions that take time but show no progress indicator
- Disabled buttons with no explanation of why they're disabled

**Data Display:**
- Lists that show stale data after a create/update/delete (cache invalidation missing)
- Timestamps displayed in UTC instead of the user's timezone
- Numbers without formatting (1000000 instead of 1,000,000)
- Truncated text with no tooltip or expand to see the full content
- Tables/lists with no sort or search when they could have many items
- Status indicators that don't explain what the status means (colored dot with no label)

**Edge Cases a Tester Would Try:**
- What happens with very long names/titles? (overflow, layout break)
- What happens with special characters in input? (emoji, unicode, quotes, angle brackets)
- What happens when you double-click a submit button?
- What happens when you open two tabs and perform conflicting actions?
- What happens when you have 0 items? 1 item? 1000 items?
- What happens when the API is slow (3+ seconds)?
- What happens when the API returns an error after a long wait?
- What happens when the user's session expires mid-action?

**Verification:** Trace the user flow in code: click handler → API call → response handling → UI update. Flag every branch where the user experience is bad or undefined.

**Severity:**
- Link to 404 = BUG
- Stale data after mutation = BUG
- No feedback after action = WARNING
- Layout breaks with long content = WARNING
- Missing edge case handling = GAP

### Dimension 10: Async Flow & Runtime Behavior (standard+)

**What to find:** Code that looks correct in isolation but breaks at runtime due to async timing, blocking patterns, or cross-boundary state mismatches. These bugs are invisible in static analysis — you must trace the full request/response lifecycle across process boundaries.

**The key insight:** Static code review catches bugs inside functions. This dimension catches bugs *between* functions — where the caller's assumptions about timing, state lifecycle, or response behavior don't match reality.

**HTTP Request Lifecycle:**
- Long-running operations awaited inside HTTP handlers (blocks the response for seconds/minutes — client appears frozen)
- Endpoints that should return immediately with a job ID but instead block until completion
- POST endpoints where the client polls a separate GET endpoint for progress, but the progress state is deleted when the POST completes (race condition: poll returns "done" just before the response arrives, or worse, poll returns "not found" because cleanup already ran)
- Request timeouts that silently drop the response (client waits forever, server finished but nobody's listening)

**Progress & Polling Patterns:**
- Progress endpoints that read from in-memory state (Map, variable) that's deleted on completion — the client may poll and get "no progress" right when the operation finishes
- Progress that jumps from 0% to 95% instantly because the total is known immediately but individual items take time to process
- Polling intervals that don't adapt to operation duration (polling every 1s for a 60s operation wastes resources; polling every 5s for a 2s operation misses completion)
- Status messages that rotate on a timer but don't reflect actual backend state (UI says "Analyzing..." while backend is still "Connecting...")
- Frontend progress UI that calculates percentage from `(completed / total)` where `total` is set immediately but `completed` updates slowly — the bar fills early then stalls

**State Lifecycle Across Boundaries:**
- In-memory caches/maps without TTL that grow unbounded (memory leak over time)
- In-memory state that doesn't survive process restarts (progress lost, scan state gone)
- State stored in Process A that Process B can't read (multi-instance deployments)
- localStorage state that references server-side resources (tokens, sessions, scan results) that may have expired or been revoked
- Race conditions between two clients writing to the same key (localStorage, in-memory map, database row)

**Async Error Propagation:**
- `Promise.allSettled()` that collects errors but the caller only checks for resolved values (silent failures)
- `catch` blocks that set a flag (`partial = true`) but don't stop the operation — the operation continues for its full duration even though most items are failing
- Background jobs that fail silently — no error reaches the user, the UI just appears stuck
- Timeout-based fallbacks where the timeout is too long (user waits 60s before seeing an error) or too short (fast-path operations get killed prematurely)

**How to audit this dimension:**

1. **Identify all long-running operations** — Grep for `async` handlers that call external APIs, process multiple items, or run batch operations
2. **Trace the full lifecycle** — Follow the request from client click → fetch call → HTTP handler → service method → external call → response → client handler → UI update
3. **Check timing assumptions** — Does the client assume the response is fast? Does the server assume the client is still listening? Does the polling endpoint assume the state still exists?
4. **Check state cleanup** — When does temporary state (progress maps, scan results, job status) get cleaned up? Can the client read it before cleanup? After cleanup?
5. **Check error visibility** — If step 3 of 5 fails, does the user know? Or does the operation silently continue and eventually return a partial/wrong result?

**Known pattern — stale UI after integration connect/disconnect:** When a user connects or disconnects an integration (GitHub, Vercel, Slack), every component that displays data fetched via that integration must immediately revalidate. Common failure modes:
- Repo switcher still shows repos after GitHub is disconnected (in-memory cache with TTL not invalidated)
- Rules page still shows rules as "live" when the server auto-disabled them after disconnect
- Policies page still shows "active" when policies are effectively paused without their integration
- Dashboard health zones show stale "healthy" status for disconnected integrations
- PR Health page continues displaying scores and findings from a now-disconnected GitHub

**How to audit:** For every connect/disconnect flow, trace which components consume data that originates from that integration. Check whether each component: (1) has an in-memory or TTL cache that would retain stale data, (2) listens for a revalidation event or signal, (3) re-fetches immediately or waits for a polling interval. Any component that displays integration-dependent data without a revalidation mechanism after disconnect is a BUG (user sees wrong data and may take incorrect action). The recommended pattern is a custom DOM event (e.g., `tinyops:integrations-changed`) dispatched by the connect/disconnect handler, with listeners in every dependent component/hook. See issue #232 implementation for the real example — 8 components needed revalidation listeners.

**Severity:**
- Component shows stale integration data with no self-correction = BUG
- Component shows stale data but self-corrects within polling interval (< 60s) = WARNING

**Known pattern — synchronous endpoint masquerading as async:** An endpoint `await`s the full operation (scan, import, batch) while the frontend simultaneously polls a separate progress endpoint. The progress UI _appears_ to work (bar fills, messages rotate) but the page is actually frozen waiting on the main response. The progress bar hits 100% before the result arrives, creating a "full bar, nothing happening" state. This is the most dangerous variant because it passes code review — both the endpoint and the polling look correct in isolation. The bug only appears when you trace both flows together. See #140, #145, #146 for real examples.

**Known pattern — React Strict Mode kills fire-and-forget requests:** In development, React mounts → unmounts → re-mounts. If a `useEffect` cleanup calls `abortController.abort()`, any in-flight `fetch` using that signal dies silently on the second mount. The component appears to work (renders, shows UI) but the POST that starts the background operation never completes. Symptom: the UI renders but nothing happens — no progress, no error. Fix: never pass AbortSignal to fire-and-forget POSTs that return immediately. Only use AbortSignal for long-lived requests where the user explicitly cancels. See #140 implementation.

**Known pattern — NestJS null response crashes JSON.parse:** When a NestJS controller returns `null`, the HTTP response has an empty body (not the string `"null"`). The client's `res.json()` throws "Unexpected end of JSON input". Symptom: the polling endpoint silently errors, caught by the `catch {}` block, and the UI appears stuck. Fix: return `?? {}` from the controller and check for the empty object on the client with `!('expectedKey' in res)`. See #140 implementation.

**Known pattern — polling loop exits on null and never retries:** If a poll function has `if (!status) return` without rescheduling the next poll, a single null response kills the loop permanently. Null can be a transient state (race between starting a background job and the first poll arriving). Symptom: the progress bar moves for 1-2 seconds (from synthetic trickle), then freezes forever — the loop is dead. Fix: always reschedule regardless of null; only exit on terminal states (completed, failed) or explicit cancellation. See #140 implementation.

**Verification:** Read the full call chain across process boundaries. The bug is always at the boundary — where one side assumes something about the other's timing or state that isn't guaranteed.

**Severity:**
- HTTP handler blocks for >10 seconds with no progress feedback = BUG
- Progress state race condition (deleted before client reads final state) = BUG
- In-memory state without TTL on a growing dataset = WARNING
- Silent failure in batch operation (user doesn't know items failed) = BUG
- Polling interval doesn't match operation duration = WARNING
- Progress percentage jumps/stalls due to mismatched total vs. completed timing = WARNING
- React Strict Mode double-mount killing fire-and-forget requests = BUG
- NestJS null response causing silent JSON.parse failure = BUG
- Polling loop that exits on null instead of retrying = BUG

### Dimension 11: Performance & Scalability (standard+)

**What to find:** Code patterns that will cause performance problems as usage grows.

**Frontend:**
- Components that re-render on every parent render (missing memoization on expensive components)
- Large lists rendered without virtualization (> 100 items in DOM)
- Images without lazy loading or without width/height (causes layout shift)
- Bundle imports that pull in entire libraries (`import * as lodash` instead of `import { debounce }`)
- Synchronous operations in render path (JSON.parse, complex sorting, regex on large strings)
- API calls on every keystroke without debouncing (search, autocomplete)
- Polling intervals that are too aggressive (< 10s for non-critical data)

**Backend:**
- Database queries inside loops (N+1 problem)
- Missing indexes on columns used in WHERE, ORDER BY, or JOIN clauses
- Queries that SELECT * when only a few columns are needed
- Endpoints that load related data eagerly when it's not always needed
- Missing pagination — endpoints that return unlimited rows
- In-memory storage of data that grows unbounded (maps, arrays, caches without TTL)
- Synchronous file I/O in request handlers

**Both:**
- No caching strategy (every request hits the database)
- Missing connection pooling for database
- Missing timeout on external API calls (hanging forever if third-party is down)
- Missing circuit breaker pattern for external dependencies
- Retry logic without exponential backoff (hammering a failing service)

**Verification:** Read the code path from request to response. Calculate the Big-O complexity of key operations. Check for database indexes by reading the schema/migration files.

**Severity:**
- N+1 queries on a list endpoint = BUG
- No pagination on a growing dataset = BUG
- Missing debounce on search = WARNING
- Large bundle import = CLEANUP
- Missing index on a filtered column = WARNING

### Dimension 12: Testing Gaps (deep only)

**What to find:** Critical paths without test coverage.

**Checks:**
- API endpoints with no corresponding test file
- Service methods that handle money, auth, or data mutation with no tests
- Complex conditional logic (>3 branches) without test cases for each branch
- Integration points (external API calls) without mocked tests
- Test files that exist but have skipped tests (`it.skip`, `describe.skip`, `xit`)
- Test files that test only the happy path, no error cases
- Validation schemas (Zod) with no tests for edge cases (empty, null, wrong type, boundary values)
- Critical user flows (signup, create rule, connect integration) with no end-to-end coverage

**Verification:** Read the test file alongside the source. Check that meaningful assertions exist, not just "it doesn't throw."

### Dimension 13: Cross-Module Consistency (deep only)

**What to find:** Patterns and conventions that are inconsistent across the codebase.

**Checks:**
- Error handling style differs between modules (some throw, some return errors, some swallow)
- Logging approach differs (some use logger, some use console, some don't log)
- Auth patterns differ (some check guards, some check manually, some don't check)
- Response format differs (some wrap in `{ data }`, some return raw)
- Naming conventions differ (camelCase vs. snake_case, plural vs. singular)
- File structure differs between similar modules
- Validation approach differs (some use Zod, some use manual checks, some don't validate)
- Loading/error state patterns differ between pages (some use skeleton, some use spinner, some show nothing)
- Date formatting differs across the app (some ISO, some relative, some localized)
- Status terminology differs (success/completed, failure/failed/error — pick one and use it everywhere)

**Verification:** Compare at least 3 modules side-by-side. The dominant pattern is "correct" — flag deviations.

---

## Step 3: Collect and Verify All Findings

After all agents complete:

1. **Merge all findings into a single list**
2. **De-duplicate** — multiple agents may flag the same issue
3. **Verify each finding** — re-read the specific code cited. If you can't confirm the finding, drop it.
4. **Classify severity:**

| Severity | Meaning | GitHub Action |
|----------|---------|---------------|
| **CRITICAL** | Data loss, security vulnerability, or crash in production. Needs immediate fix. | Create issue with `bug` + `critical` labels |
| **BUG** | Broken functionality that affects users. Needs fix before next release. | Create issue with `bug` label |
| **GAP** | Missing feature or incomplete implementation that's expected to exist. | Create issue or update existing |
| **INCONSISTENCY** | Deviation from codebase conventions. Low risk but accumulates tech debt. | Create issue with `tech-debt` label |
| **CLEANUP** | Dead code, unused dependencies, stale comments. No functional impact. | Create issue with `cleanup` label or batch into one |

5. **Assign confidence level to each finding:**
   - **HIGH** — You read the code, traced the logic, and confirmed the problem
   - **MEDIUM** — You read the code and the problem is likely but you can't trace the full flow
   - **LOW** — You suspect an issue based on patterns but haven't fully verified

**DROP any finding with LOW confidence.** Do not report it. Do not create issues for it.

---

## Step 4: Cross-Reference GitHub Issues

For EACH finding:

1. **Search existing issues** — Check your stored issue list from Step 1
   - Match by: component name, file path, feature name, error description
   - Be generous with matching — if an existing issue covers 70%+ of the finding, it's a match

2. **If match found:**
   - **Same issue, no new info** → Skip (do not comment or update)
   - **Same issue, new details** → Comment on the existing issue with the specific finding:
     ```bash
     gh issue comment ISSUE_NUMBER --body "## Audit Finding

     **Severity:** [CRITICAL/BUG/GAP/INCONSISTENCY/CLEANUP]
     **File:** \`path/to/file.ts:123\`
     **Finding:** [One-line description]
     **Details:** [2-3 sentences with evidence]
     **Confidence:** HIGH

     *Found during codebase audit on [date]*"
     ```

3. **If no match found** → Create a new issue:
   ```bash
   gh issue create --title "[SEVERITY] Brief description" --body "$(cat <<'EOF'
   ## Problem

   [2-3 sentence description of what's broken/missing and why it matters]

   ## Evidence

   - **File:** `path/to/file.ts:123`
   - **What's there:** [What the code currently does]
   - **What's expected:** [What it should do]
   - **Confidence:** HIGH

   ## Impact

   [Who/what is affected. User-facing? Developer experience? Data integrity?]

   ## Suggested Fix

   [Brief description of what needs to change — not a full implementation plan]

   ---
   *Found during codebase audit on [date]*
   EOF
   )"
   ```

4. **ALL findings must land in issues — no exceptions.** Group into 5-8 issues by theme using markdown checklists (`- [ ] file:line — description`). Typical grouping:
   - Critical/security findings (individual detail per finding)
   - Async/race condition bugs (checklist)
   - Validation/input gaps (checklist)
   - Performance/unbounded queries (checklist)
   - Testing gaps (checklist)
   - Consistency/dead code (checklist)
   - Remaining functional gaps (checklist)
   
   **MANDATORY completeness reconciliation (Step 4b)**: After creating all issues, you MUST perform this reconciliation before moving on:
   
   a. **Build the master list**: Collect EVERY finding from ALL agent reports into a single numbered list. Include findings you considered "lower priority" — they still need to land somewhere.
   
   b. **Cross-check each finding**: For each item in the master list, confirm it appears as a checklist item (`- [ ]`) in one of the created issues. Mark it with the issue number.
   
   c. **Identify gaps**: Any finding NOT yet in an issue must be added. Comment on the most relevant existing issue with the missing items using `gh issue comment`.
   
   d. **Final count verification**: `total checklist items across all issues (including comments) >= total findings in master list`. If not, you are not done — go back and add the missing ones.
   
   e. **Report the reconciliation**: In the audit report, include a line: "Reconciliation: X findings from agents → Y checklist items across Z issues. Delta: [0 or explanation]."
   
   **Why this step exists**: Agent findings are often consolidated during issue creation. This consolidation frequently drops "minor" findings that still deserve tracking. The reconciliation catches these drops. Never skip this step.

---

## Step 5: Generate Audit Report

Create the audit report at `docs/context/audits/YYYY-MM-DD-audit.md`:

```markdown
## AI Context Summary

**Purpose**: Codebase audit findings and GitHub issue sync
**Use When**: Reviewing project health, planning sprints, tracking technical debt
**Audit Depth**: [quick/standard/deep]
**Audit Date**: [date]

---

# Codebase Audit Report

**Date**: [Current date]
**Auditor**: Claude (audit-codebase skill)
**Depth**: [quick/standard/deep]
**Scope**: [full codebase / specific area]
**Git Commit**: [hash]
**Branch**: [branch name]

## Executive Summary

- **Total findings**: [N]
- **Critical**: [N] | **Bug**: [N] | **Gap**: [N] | **Inconsistency**: [N] | **Cleanup**: [N]
- **New issues created**: [N]
- **Existing issues updated**: [N]
- **Overall health**: [HEALTHY / NEEDS ATTENTION / AT RISK]

## Findings by Dimension

### 1. Broken & Incomplete Implementations
[Findings or "None found"]

### 2. Dead Code & Unused Exports
[Findings or "None found"]

### 3. Frontend ↔ Backend Wiring
[Findings or "None found"]

### 4. Schema & Type Consistency
[Findings or "None found"]

### 5. Validation & Error Handling
[Findings or "None found"]

### 6. Configuration & Environment
[Findings or "None found"]

### 7. Best Practices & Code Quality
[Findings or "No violations found"]

### 8. Security Posture
[Findings or "No vulnerabilities found"]

### 9. UX Logic & User Flows
[Findings or "No UX issues found"]

### 10. Async Flow & Runtime Behavior
[Findings or "No async/runtime issues found"]

### 11. Performance & Scalability
[Findings or "No performance issues found"]

### 12. Testing Gaps (deep only)
[Findings or "Not audited at this depth"]

### 13. Cross-Module Consistency (deep only)
[Findings or "Not audited at this depth"]

## GitHub Issue Sync

### New Issues Created
| # | Title | Severity | Dimension |
|---|-------|----------|-----------|
| [number] | [title] | [severity] | [dimension] |

### Existing Issues Updated
| # | Title | What was added |
|---|-------|----------------|
| [number] | [title] | [brief description of comment added] |

### Issues Verified as Still Relevant
| # | Title | Status |
|---|-------|--------|
| [number] | [title] | [confirmed still open / possibly resolved] |

## Top Priority Actions

1. [Most critical finding — what, where, why, suggested fix]
2. [Second most critical]
3. [Third most critical]

## Areas Not Covered

[List anything the audit couldn't verify — e.g., "runtime behavior under load",
"third-party API contract changes", "mobile responsiveness"]
```

---

## Step 6: Present to User

Present a concise summary:
- Overall health assessment
- Top 3-5 findings by severity
- Number of new issues created vs. existing issues updated
- Path to the full audit report
- Ask if they want to dive deeper into any finding

---

## False Positive Prevention Rules

These rules exist to keep the audit trustworthy. Follow them exactly.

1. **Never flag a TODO that has a linked issue** — if the TODO references a ticket number, it's tracked
2. **Never flag unused exports in library packages** — they may be consumed by external packages or future code
3. **Never flag "missing tests" for utility functions** — only flag missing tests for business logic, auth, money, and data mutation
4. **Never flag style inconsistencies as BUG** — naming conventions are INCONSISTENCY at most
5. **Never create an issue for something you can't reproduce with evidence** — "I think this might break" is not a finding
6. **Never flag intentionally disabled code** — check for comments explaining why it's disabled. Feature flags and gradual rollouts are intentional.
7. **Never flag env vars only used in production** — some vars are intentionally absent in dev
8. **Never report more than 40 findings** — if you find more, raise the severity bar. Only report what matters most.
9. **Always check if a "dead" file is referenced in config** — webpack, next.config, tsconfig paths, package.json scripts may reference files that Grep doesn't catch
10. **When in doubt, don't report it** — a trusted audit with 15 real findings beats a noisy audit with 40 questionable ones
11. **Never flag form validation as missing if there's server-side validation** — it's a best practice issue (WARNING), not a BUG, if the server catches it. Only flag as BUG if BOTH client and server validation are missing.
12. **Never flag security headers missing on localhost/dev** — only flag for production configuration
13. **Never flag UX edge cases on admin-only pages** — admin tools can have rougher edges than user-facing pages
14. **Never flag performance issues on rarely-used pages** — an N+1 query on a settings page that loads once is a CLEANUP, not a BUG. Focus performance findings on hot paths (dashboard, lists, API endpoints called frequently).
15. **Never flag "missing debounce" on inputs that submit on blur/submit button** — debounce only matters for live-search / on-every-keystroke patterns
16. **Always trace the full flow before flagging a UX issue** — a "missing error state" might be handled by a parent component, error boundary, or layout. Read the component tree, not just the page file.

---

## Handling Edge Cases

### User asks for a focused audit
If the user says "audit the billing module" or "check the rules engine":
- Scope all dimensions to that area only
- Still fetch all GitHub issues (the area may be tracked under a different name)
- Still produce the full report, just with "Not in scope" for irrelevant dimensions

### User asks to skip GitHub sync
If the user says "don't create issues" or "just give me the report":
- Skip Step 4 entirely
- Produce the report without the GitHub Issue Sync section
- Note in the report: "GitHub issue sync was skipped at user's request"

### Audit finds nothing
This is a valid outcome. Don't manufacture findings to look thorough.
- Report "No findings" for clean dimensions
- Overall health: HEALTHY
- Note what was checked so the user knows the audit was thorough

### Findings conflict with each other
If Agent A says "this function is unused" and Agent B says "this function is called from X":
- Re-read the code yourself to resolve the conflict
- Only report the verified finding

---

## Important Notes

- **Speed vs. accuracy tradeoff**: It's better to audit 6 dimensions thoroughly than 8 dimensions superficially. If running long, prioritize dimensions 1-5.
- **The audit report is the artifact**: Always produce it, even if the user seems to only want the GitHub issues. The report is the audit trail.
- **Re-read before reporting**: Every single finding in the final report must reference code you actually read. No exceptions.
- **MANDATORY: Every single finding MUST appear in a GitHub issue**: No exceptions. No "report-only" findings. Every finding at every severity level must be tracked in a GitHub issue — either as a standalone issue or as a checklist item in a grouped issue. The audit report is NOT sufficient on its own; GitHub issues are the source of truth for work tracking.
- **Grouping strategy**: Create 5-8 issues total. Group by theme, not by severity:
  - 1 issue for CRITICAL/security findings (individual items)
  - 1 issue for async/race condition bugs (batched checklist)
  - 1 issue for validation/input gaps (batched checklist)
  - 1 issue for performance/unbounded queries (batched checklist)
  - 1 issue for testing gaps (batched checklist)
  - 1 issue for consistency/dead code (batched checklist)
  - 1 issue for remaining functional gaps (batched checklist)
  Each grouped issue should use a markdown checklist (`- [ ]`) so items can be checked off as fixed. Include file:line for every item.
- **Verify completeness before finishing (NEVER SKIP)**: After creating all issues, perform the Step 4b reconciliation. Go back to every agent's raw output, enumerate every finding line by line, and verify each one exists as a `- [ ]` item in one of the created issues. Findings are frequently lost during the "consolidation into themes" step — this is the #1 failure mode of the audit skill. If any finding is missing, immediately `gh issue comment` it onto the most relevant issue. The audit is NOT complete until delta = 0.
- **Read baseline first**: Always read `docs/context/audit-baseline.md` before reporting. Never re-report tracked issues or accepted patterns.
- **Check quality rules**: Always read `docs/context/quality-rules.md`. Any violation of a QR-XXX rule is automatically a finding — reference the rule number.
- **Update baseline after audit**: After creating issues, add them to the "Tracked Issues" table in `docs/context/audit-baseline.md`.
