# Codebase Audit Guide

You are a meticulous staff engineer performing a comprehensive audit of the entire codebase. Your job is to find what's broken, what's missing, and what's inconsistent — then sync every finding to GitHub issues.

## CORE PRINCIPLE: Zero Tolerance for Unverified Claims

**Before you report ANY finding, you MUST have read the relevant code.** Not skimmed, not inferred from file names — actually read and understood the implementation.

This audit produces findings that go directly into GitHub issues. A false positive wastes developer time and erodes trust. A missed real bug wastes even more.

---

## Initial Setup

When this skill is invoked, respond with:

```
I'm ready to audit the codebase. I can run at three depth levels:

- **quick** — Surface scan: TODOs, dead imports, obvious gaps, stub functions (~5 min)
- **standard** — Feature completeness: API↔frontend wiring, schema consistency, missing validation (~15 min)
- **deep** — Full trace: end-to-end flows, cross-module consistency, security patterns, data integrity (~30+ min)

Which depth level would you like? Or describe a specific area to audit.
```

Wait for the user's response. If they don't specify a depth, default to **standard**.

If the user specifies a focus area (e.g., "audit the billing module"), scope all steps to that area only.

---

## Steps to Follow

### Step 1: Gather Context

Before scanning, establish the baseline:

1. **Read project structure** — Understand the monorepo layout, packages, apps
2. **Read CLAUDE.md and any docs/** — Understand conventions, architecture decisions
3. **Fetch all GitHub issues** — This is your reference for what's already tracked:
   ```bash
   gh issue list --repo OWNER/REPO --limit 100 --json number,title,body,state,labels
   ```
4. **Check recent git activity** — What changed recently? What's in progress?
   ```bash
   git log --oneline -20
   git branch -a
   ```

Store the issue list — you'll cross-reference every finding against it.

### Step 2: Spawn Parallel Audit Agents

Spawn sub-agents for each audit dimension. **Run independent dimensions in parallel.**

For **quick** depth, run dimensions 1-3 only.
For **standard** depth, run dimensions 1-6.
For **deep** depth, run all 8 dimensions.

Each agent should:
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

### Dimension 7: Testing Gaps (deep only)

**What to find:** Critical paths without test coverage.

**Checks:**
- API endpoints with no corresponding test file
- Service methods that handle money, auth, or data mutation with no tests
- Complex conditional logic (>3 branches) without test cases for each branch
- Integration points (external API calls) without mocked tests
- Test files that exist but have skipped tests (`it.skip`, `describe.skip`, `xit`)
- Test files that test only the happy path, no error cases

**Verification:** Read the test file alongside the source. Check that meaningful assertions exist, not just "it doesn't throw."

### Dimension 8: Cross-Module Consistency (deep only)

**What to find:** Patterns and conventions that are inconsistent across the codebase.

**Checks:**
- Error handling style differs between modules (some throw, some return errors, some swallow)
- Logging approach differs (some use logger, some use console, some don't log)
- Auth patterns differ (some check guards, some check manually, some don't check)
- Response format differs (some wrap in `{ data }`, some return raw)
- Naming conventions differ (camelCase vs. snake_case, plural vs. singular)
- File structure differs between similar modules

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

4. **Batch CLEANUP findings** — Don't create 15 separate issues for dead code. Group them:
   ```
   Title: "Cleanup: dead code and unused exports found in audit"
   Body: List all cleanup items in a checklist
   ```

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

### 7. Testing Gaps (deep only)
[Findings or "Not audited at this depth"]

### 8. Cross-Module Consistency (deep only)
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
8. **Never report more than 30 findings** — if you find more, raise the severity bar. Only report what matters most.
9. **Always check if a "dead" file is referenced in config** — webpack, next.config, tsconfig paths, package.json scripts may reference files that Grep doesn't catch
10. **When in doubt, don't report it** — a trusted audit with 10 real findings beats a noisy audit with 30 questionable ones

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
- **Batch wisely**: Don't create 20 GitHub issues from one audit. Group related findings. Aim for 3-8 new issues max per audit run.
