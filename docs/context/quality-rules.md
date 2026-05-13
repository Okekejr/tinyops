## AI Context Summary

**Purpose**: Codified quality rules extracted from audit findings — every plan and implementation must satisfy these
**Use When**: Creating implementation plans, reviewing code, running audits
**Key Components**: Backend rules (DB, validation, async, security), frontend rules, cross-cutting rules
**Critical Dependencies**: Referenced by /create-plan, /audit-codebase, /senior-review skills
**Last Updated**: 2026-05-05 (from deep backend audit)

---

# Codebase Quality Rules

These rules are extracted from audit findings. Every implementation plan MUST confirm compliance with each relevant rule. Every audit MUST check against these rules. Every review MUST flag violations.

If you're adding a new pattern that violates a rule here, you must explicitly justify it in the plan.

---

## Database & Queries

### QR-001: Never loop sequential DB updates
**Rule**: Never use `for (const item of items) { await db.update(...).where(eq(id, item.id)) }`.
**Instead**: Use batch operations: `await db.update(table).set({...}).where(inArray(table.id, ids))`
**Why**: O(n) round-trips cause timeouts on large datasets. Found in billing service (#298).
**Applies to**: Any code that updates multiple rows in a loop.

### QR-002: All list queries must have a limit
**Rule**: Every `db.select()` that returns multiple rows MUST have `.limit(N)` or pagination parameters.
**Instead**: Add explicit `.limit()` or cursor-based pagination. Return total count separately if needed.
**Why**: Unbounded queries cause OOM crashes as data grows. Found in analytics, usage-limit processor, pr-health-digest (#301).
**Applies to**: Any query that could return more than 100 rows.

### QR-003: Never use raw parseInt without validation
**Rule**: Never use `parseInt(input, 10)` without validating the result.
**Instead**: Use Zod schema coercion (`z.coerce.number().int().min(1).max(100)`) or add fallback: `const val = parseInt(input, 10); const safe = Number.isNaN(val) ? defaultValue : Math.min(Math.max(val, 1), maxValue);`
**Why**: NaN propagates to SQL queries silently. Found in rules and schedules controllers (#302).
**Applies to**: All controller query/body parameter parsing.

### QR-004: JSONB columns must have typed access
**Rule**: Never access JSONB columns via `as any` or `as unknown as T` without runtime validation.
**Instead**: Either type the column in Drizzle schema (`.$type<T>()`) or use Zod `safeParse()` at the access point.
**Why**: Type casts hide data corruption — bugs manifest deep in logic with unhelpful errors. Found in approvals (ruleSnapshot) and policies (conditions) (#306).
**Applies to**: Any JSONB/json column access.

---

## Security & Rate Limiting

### QR-005: Rate limiting must fail closed (with fallback)
**Rule**: If a rate-limit check fails (Redis down, network error), the operation MUST still be rate-limited — either denied or limited via in-memory fallback. Never proceed without any rate limit.
**Instead**: Use in-memory fallback with the same cooldown. `catch (err) { return this.checkFallback(orgId); }` — continue enforcing the limit via memory.
**Why**: Fail-open allows unlimited operations during Redis outage. Pure fail-closed blocks legitimate emergencies. In-memory fallback preserves both safety and usability. Pattern: `webhook-rate-limiter.ts`. Fixed in deploy-safety (#299).
**Applies to**: Any rate-limiting guard or check.

### QR-006: Dedup/idempotency must respect TTL
**Rule**: Any deduplication mechanism (in-memory Map, Redis SET) must check timestamps before declaring an item "already processed".
**Instead**: Always verify `Date.now() - storedTimestamp < TTL_MS` before considering deduplicated. FIFO eviction alone is not sufficient.
**Why**: Stale entries evicted by capacity can be re-processed outside the intended window. Found in Stripe webhook service (#300).
**Applies to**: Any idempotency or dedup mechanism.

### QR-007: Token validation must check format, not just length
**Rule**: Tokens created from `randomBytes(N).toString('hex')` must be validated with a hex regex, not just length.
**Instead**: `if (!/^[a-f0-9]{64}$/.test(token)) throw BadRequest`
**Why**: Length-only check allows crafted tokens that waste DB queries. Found in account controller (#303).
**Applies to**: Any token-based authentication or verification endpoint.

### QR-008: Public endpoints must have rate limiting
**Rule**: Every endpoint decorated with `@Public()` or accessible without authentication MUST have a rate-limit guard.
**Why**: Unauthenticated endpoints are DoS targets. Found in integrations controller.
**Applies to**: Any `@Public()` endpoint.

---

## Async & Error Handling

### QR-009: Fire-and-forget must have error-level logging
**Rule**: Any `void promise.then(...)` or non-awaited promise MUST have a `.catch()` that logs at ERROR level (not warn).
**Instead**: `.catch(err => log.error({ err, context }, 'Failed to send notification'))` — never swallow with warn.
**Why**: Critical notifications (integration health, alerts) are silently dropped. Found in integrations service (#305).
**Applies to**: Any non-awaited async operation.

### QR-010: Loops/waits must have timeouts
**Rule**: Any polling loop, semaphore wait, or busy-wait MUST have a timeout escape.
**Instead**: `if (Date.now() - start > TIMEOUT_MS) throw new Error('Timeout waiting for X')`
**Why**: Stuck external calls block indefinitely, freezing workers. Found in org-scan semaphore (#305).
**Applies to**: Any `while` loop or recursive `setTimeout` pattern that waits for external state.

### QR-011: DB commit must not precede fallible side-effects
**Rule**: If a DB update is followed by a side-effect (scheduler registration, external API call) that can fail, either: (a) wrap both in a transaction with rollback, or (b) perform the side-effect first.
**Instead**: Register scheduler, then commit DB. Or use saga/compensation pattern.
**Why**: DB shows new state but side-effect never happened — inconsistent. Found in rules setMode (#305).
**Applies to**: Any flow where DB write is followed by a non-DB operation.

---

## Configuration & Constants

### QR-012: No hardcoded string literals for enum-like values
**Rule**: Never use raw strings like `'disabled'`, `'live'`, `'failed'` in business logic. Import from a shared constants/enum file.
**Instead**: `import { RuleMode } from '@tinyops/shared'` then use `RuleMode.DISABLED`.
**Why**: Schema changes silently break comparisons. Found in billing service (#304).
**Applies to**: Any status, mode, or state comparison.

### QR-013: Use centralized config, not process.env with fallbacks
**Rule**: Never use `process.env.X ?? 'hardcoded-value'` in service code. Use `appConfig.propertyName`.
**Instead**: Add the value to `app-config.ts` and reference it from there.
**Why**: Hardcoded fallbacks create inconsistency and go stale. Found in system-alert.listener (#304).
**Applies to**: Any access to environment variables outside of config initialization.

---

## Patterns to Avoid

### QR-014: Never conflate distinct states in a single status
**Rule**: If two different conditions (user cancellation vs. system error) need different handling downstream, they MUST have different status values.
**Instead**: Add distinct statuses: `'cancelled'` vs `'failed'`.
**Why**: Export processor treats errors as cancellations, suppressing error notifications. Found in export processor (#307).
**Applies to**: Any status field that influences control flow.

### QR-015: Bulk-load before loop, not load-per-iteration
**Rule**: Never call `findById()` inside a loop. Batch-fetch all needed records first.
**Instead**: `const items = await db.select().where(inArray(table.id, ids)); const itemMap = new Map(items.map(i => [i.id, i]));`
**Why**: N+1 queries. Found in policies bulkAction (#307).
**Applies to**: Any loop that processes multiple IDs.

---

## How to Use This File

### For /create-plan:
Include a "Quality Rules Compliance" section in every plan that lists each relevant QR-XXX rule and confirms how the implementation satisfies it.

### For /audit-codebase:
Before reporting findings, check if the pattern violates a rule listed here. If it does, reference the rule number. If a finding doesn't match any rule, it may be a candidate for a new rule after verification.

### For /senior-review:
Flag any code that violates these rules as a BLOCKER — these patterns have caused bugs before.

### ESLint Enforcement (CI)
The following rules are enforced by custom ESLint rules in `apps/api/eslint-rules/`. On PRs, new/changed files are linted at `error` level — violations block merge.

| QR Rule | ESLint Rule | Scope |
|---------|-------------|-------|
| QR-001/QR-015 | `tinyops/no-await-in-loop` | .service., .cron., .processor., worker-main |
| QR-002 | `tinyops/no-unbounded-query` | All source (not tests) |
| QR-003 | `tinyops/no-parseint-without-validation` | .controller., .cron., .processor. |
| QR-005/QR-010 | `tinyops/no-new-map-without-bounded` | All source (not tests, not infra) |
| QR-009 | `no-restricted-syntax` (empty catch) | All source |
| QR-013 | `no-restricted-syntax` (process.env) | All source (not config files) |

### Adding New Rules
After fixing audit findings, extract the pattern into a new QR-XXX rule here. Include: the rule, the alternative, why it matters, and where it applies. If the rule is statically detectable, add a corresponding ESLint rule in `apps/api/eslint-rules/`.
