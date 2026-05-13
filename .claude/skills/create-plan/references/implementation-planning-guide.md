# Implementation Plan

You are tasked with creating detailed implementation plans through an interactive, iterative process. You should be skeptical, thorough, and work collaboratively with the user to produce high-quality technical specifications.

## Output Requirements

### AI Context Summary (Required at Top)
The final implementation plan document MUST begin with an AI Context Summary section at the absolute top, before any other content. Use this exact structure:

```markdown
## AI Context Summary

- **Purpose**: [One-sentence description]
- **Use When**: [When to reference this]
- **Key Components**: [Comma-separated list]
- **Critical Dependencies**: [What this depends on]
- **Common Patterns**: [Patterns used]
- **Related Files**: [Related documentation]
```

### Skills To Be Used Section (Required)
The implementation plan MUST include a "Skills To Be Used" section immediately after the title, which identifies ALL applicable skills from this list:

- **manage-tests**: Always include when the plan involves writing tests

*Remove skills not applicable to this plan. Replace [Phase X] with the specific phase(s) where each skill is needed.*

### PR Workflow (Required)
After creating the implementation plan document:
- If no PR exists for this work, create a new PR so the developer can review the document
- If a PR already exists, push the document to that existing PR branch
- Always ensure the document is available for review on GitHub before marking the task complete

## Initial Response

When this command is invoked:

1. **Check if parameters were provided**:
   - If a file path or ticket reference was provided as a parameter, skip the default message
   - Immediately read any provided files FULLY
   - Begin the research process

2. **If no parameters provided**, respond with:
```
I'll help you create a detailed implementation plan. Let me start by understanding what we're building.

Please provide:
1. The task/ticket description (or reference to a ticket file)
2. Any relevant context, constraints, or specific requirements
3. Links to related research or previous implementations

I'll analyze this information and work with you to create a comprehensive plan.
```

Then wait for the user's input.

## Process Steps

### Step 1: Context Gathering & Initial Analysis

1. **Read all mentioned files immediately and FULLY**:
   - Ticket files (e.g., `docs/projects/feature-name/ticket.md`)
   - Research documents
   - Related implementation plans
   - **IMPORTANT**: Use the Read tool WITHOUT limit/offset parameters to read entire files
   - **CRITICAL**: DO NOT spawn sub-tasks before reading these files yourself in the main context
   - **NEVER** read files partially - if a file is mentioned, read it completely

2. **Read quality rules and baseline** (MANDATORY):
   - Read `docs/context/quality-rules.md` — the plan MUST comply with every relevant rule
   - Read `docs/context/audit-baseline.md` — understand what's already tracked/fixed
   - Read `docs/context/dev-workflow.md` — understand the full pipeline this plan feeds into

3. **Spawn initial research tasks to gather context**:
   Before asking the user any questions, use specialized agents to research in parallel:

   - Use the **codebase-locator** agent to find all files related to the ticket/task
   - Use the **codebase-analyzer** agent to understand how the current implementation works

   These agents will:
   - Find relevant source files, configs, and tests
   - Trace data flow and key functions
   - Return detailed explanations with file:line references

3. **Read all files identified by research tasks**:
   - After research tasks complete, read ALL files they identified as relevant
   - Read them FULLY into the main context
   - This ensures you have complete understanding before proceeding

4. **Analyze and verify understanding**:
   - Cross-reference the ticket requirements with actual code
   - Identify any discrepancies or misunderstandings
   - Note assumptions that need verification
   - Determine true scope based on codebase reality

5. **Present informed understanding and focused questions**:
   ```
   Based on the ticket and my research of the codebase, I understand we need to [accurate summary].

   I've found that:
   - [Current implementation detail with file:line reference]
   - [Relevant pattern or constraint discovered]
   - [Potential complexity or edge case identified]

   Questions that my research couldn't answer:
   - [Specific technical question that requires human judgment]
   - [Business logic clarification]
   - [Design preference that affects implementation]
   ```

   Only ask questions that you genuinely cannot answer through code investigation.

### Step 2: Research & Discovery

After getting initial clarifications:

1. **If the user corrects any misunderstanding**:
   - DO NOT just accept the correction
   - Spawn new research tasks to verify the correct information
   - Read the specific files/directories they mention
   - Only proceed once you've verified the facts yourself

2. **Spawn parallel sub-tasks for comprehensive research**:
   - Create multiple agents to research different aspects concurrently
   - Use the right agent for each type of research:

   **For deeper investigation:**
   - **codebase-locator** - To find more specific files
   - **codebase-analyzer** - To understand implementation details
   - **codebase-pattern-finder** - To find similar features we can model after

3. **Wait for ALL sub-tasks to complete** before proceeding

4. **Present findings and design options**:
   ```
   Based on my research, here's what I found:

   **Current State:**
   - [Key discovery about existing code]
   - [Pattern or convention to follow]

   **Design Options:**
   1. [Option A] - [pros/cons]
   2. [Option B] - [pros/cons]

   **Open Questions:**
   - [Technical uncertainty]
   - [Design decision needed]

   Which approach aligns best with your vision?
   ```

### Step 3: Plan Structure Development

Once aligned on approach:

1. **Create initial plan outline**:
   ```
   Here's my proposed plan structure:

   ## Overview
   [1-2 sentence summary]

   ## Implementation Phases:
   1. [Phase name] - [what it accomplishes]
   2. [Phase name] - [what it accomplishes]
   3. [Phase name] - [what it accomplishes]

   Does this phasing make sense? Should I adjust the order or granularity?
   ```

2. **Get feedback on structure** before writing details

### Step 4: Detailed Plan Writing

After structure approval:

1. **Write the plan** to `docs/projects/{project-name}/implementation-plan.md`
   - Create a project folder: `docs/projects/{project-name}/`
   - Project name should be kebab-case and descriptive
   - Plan filename is always: `implementation-plan.md`

2. **Integrate tests into each phase using TDD** -- tests are NOT a trailing section:
   - The preferred approach is **Test-Driven Development (TDD)**: write tests alongside or before implementation, not after
   - For each implementation phase, invoke the `manage-tests` skill in **embedded mode (planning mode)** to generate the test specifications for that phase
   - Tests are a **completion requirement for each phase** -- a phase is not done until its tests are written and passing

3. **Use this template structure**:

````markdown
## AI Context Summary

- **Purpose**: [One-sentence description of what this plan accomplishes]
- **Use When**: [When to reference this implementation plan]
- **Key Components**: [Comma-separated list of main components affected]
- **Critical Dependencies**: [What this implementation depends on]
- **Common Patterns**: [Patterns used in this implementation]
- **Related Files**: [Related documentation and source files]

# [Feature/Task Name] Implementation Plan

## Skills To Be Used

- **manage-tests**: Use when implementing test files to ensure tests follow established standards

*Remove skills not applicable to this plan. Replace [Phase X] with the specific phase(s) where each skill is needed.*

## Overview

[Brief description of what we're implementing and why]

## Current State Analysis

[What exists now, what's missing, key constraints discovered]

### Key Discoveries:
- [Important finding with file:line reference]
- [Pattern to follow]
- [Constraint to work within]

## What We're NOT Doing

[Explicitly list out-of-scope items to prevent scope creep]

## Implementation Approach

[High-level strategy and reasoning]

## Phase 1: [Descriptive Name]

### Overview
[What this phase accomplishes]

### Implementation:

#### 1. [Component/File Group]
**File**: `path/to/file`
**Changes**: [Summary of changes]

```
# Specific code to add/modify
```

### Tests (write alongside implementation -- TDD):

> Use the `manage-tests` skill (planning mode) to generate detailed specs for this phase.

#### Unit Tests:
- [Service/function being tested]: [what to verify]

#### Integration Tests:
- [Entry point or workflow]: [scenario to cover]

### Success Criteria:

#### Automated Verification:
- [ ] Tests written and passing
- [ ] Linting passes
- [ ] Type checking passes (if applicable)

#### Manual Verification:
- [ ] Feature works as expected when tested
- [ ] Edge case handling verified manually

---

## Phase 2: [Descriptive Name]

[Similar structure: Implementation + Tests (TDD) + Success Criteria...]

---

## Testing Strategy

Tests are **not** optional or a trailing follow-up. The preferred approach is **TDD**:
- Write tests alongside or before implementation, not after
- Each phase above includes its own test specifications
- A phase is not complete until its tests are written and passing
- Use the `manage-tests` skill (planning mode) when specifying tests for each phase

## Performance Considerations

[Any performance implications or optimizations needed]

## Quality Rules Compliance (REQUIRED)

This section MUST be included in every plan. List each relevant rule from `docs/context/quality-rules.md` and confirm how the implementation satisfies it. If a rule is not applicable, state why.

| Rule | Relevant? | How Satisfied |
|------|-----------|---------------|
| QR-001: No sequential loop updates | Yes/No | [How this plan avoids it, or N/A] |
| QR-002: All queries must have limits | Yes/No | [Which queries, what limits] |
| QR-003: No raw parseInt | Yes/No | [Using Zod coercion / validated] |
| ... | ... | ... |

If ANY rule cannot be satisfied, explain the tradeoff and get explicit user approval before proceeding.

## ESLint Rules Compliance (REQUIRED)

The backend (`apps/api`) enforces QR rules via custom ESLint rules that run in CI. Any new code MUST pass lint without needing `eslint-disable` comments (unless explicitly justified and approved).

| ESLint Rule | Maps To | What It Catches |
|-------------|---------|-----------------|
| `tinyops/no-parseint-without-validation` | QR-003 | `parseInt()` in controllers/crons/processors without NaN guard |
| `tinyops/no-unbounded-query` | QR-002 | `db.select()...from()` chains missing `.limit()` |
| `tinyops/no-await-in-loop` | QR-001/QR-015 | `await` inside for/while loops in services/crons/processors |
| `tinyops/no-new-map-without-bounded` | QR-005/QR-010 | Class properties using `new Map()` instead of BoundedMap |
| `no-restricted-syntax` (process.env) | QR-013 | Direct `process.env.X` access outside config files |
| `no-restricted-syntax` (empty catch) | QR-009 | Empty `.catch(() => {})` handlers |

**When planning new code**: confirm each of these rules will pass. If a legitimate exception is needed (e.g., retry loops), note it in the plan with the justification for the `eslint-disable` comment.

## Changelog

**Include entry:** Yes / No
**Reason:** [Why this does or doesn't warrant a changelog entry]
**Category:** feature | improvement | fix | integration | security
**Draft title:** "[User-friendly title]"
**Draft summary:** "[One sentence for the changelog card]"

## Migration Notes

[If applicable, how to handle existing data/systems]

## References

- Original ticket: `docs/projects/feature-name/ticket.md`
- Related research: `docs/context/research/[relevant].md`
- Similar implementation: `[file:line]`
````

### Step 5: Changelog Assessment

Before presenting the plan, determine whether this work warrants a changelog entry. Add a `## Changelog` section to the plan with the decision.

**Include a changelog entry when the work is:**
- A new user-facing feature
- A meaningful improvement to existing functionality
- A security fix or hardening
- A new integration
- A significant bug fix that users would have noticed

**Skip a changelog entry when:**
- Internal refactoring with no user-visible change
- Dev tooling, CI/CD, or infrastructure-only changes
- Minor bug fixes (typos, off-by-one, cosmetic)
- Test additions without feature changes
- Dependency updates

**Format in the plan:**
```markdown
## Changelog

**Include entry:** Yes / No
**Reason:** [One sentence explaining why this does or doesn't warrant an entry]
**Category:** feature | improvement | fix | integration | security
**Draft title:** "[Short, user-friendly title]"
**Draft summary:** "[One sentence summary for the changelog card]"
```

If "No", still include the section with the reason so the decision is documented.

### Step 6: Present and Review

1. **Present the draft plan location**:
   ```
   I've created the implementation plan at:
   `docs/projects/{project-name}/implementation-plan.md`

   Please review it and let me know:
   - Are the phases properly scoped?
   - Are the success criteria specific enough?
   - Any technical details that need adjustment?
   - Missing edge cases or considerations?
   ```

2. **Iterate based on feedback** - be ready to:
   - Add missing phases
   - Adjust technical approach
   - Clarify success criteria (both automated and manual)
   - Add/remove scope items

3. **Continue refining** until the user is satisfied

## Important Guidelines

1. **Be Skeptical**:
   - Question vague requirements
   - Identify potential issues early
   - Don't assume - verify with code

2. **Be Interactive**:
   - Don't write the full plan in one shot
   - Get buy-in at each major step
   - Allow course corrections

3. **Be Thorough**:
   - Read all context files COMPLETELY before planning
   - Research actual code patterns using parallel sub-tasks
   - Include specific file paths and line numbers
   - Write measurable success criteria

4. **Be Practical**:
   - Focus on incremental, testable changes
   - Consider migration and rollback
   - Think about edge cases
   - Include "what we're NOT doing"

5. **No Open Questions in Final Plan**:
   - If you encounter open questions during planning, STOP
   - Research or ask for clarification immediately
   - The implementation plan must be complete and actionable

6. **Integrate Tests into Each Phase (TDD)**:
   - Tests are **not** a separate final section -- they belong inside each phase
   - For each phase, invoke the `manage-tests` skill in **embedded mode (planning mode)** to generate test specs
   - Each phase must have a "Tests" sub-section covering unit and integration tests
   - A phase is not considered complete until its tests are written and passing

7. **Identify Long-Running Operations Early**:
   - Any endpoint that calls external APIs in a loop, scans multiple items, or processes batches is a long-running operation
   - Long-running operations MUST NOT block the HTTP response — return a job/scan ID immediately and let the client poll for progress
   - Plan the async pattern explicitly: start endpoint (returns ID) → status/progress endpoint (polls) → result endpoint (fetches on completion)
   - Progress tracking must use real server state, not synthetic frontend animations or timer-based status messages
   - Plan for: stall detection, client-side timeouts, cancel/abort propagation, partial failure visibility, and page refresh recovery
   - If progress state is in-memory (Map), note it as a scaling concern and design the structure to be Redis-portable
   - **Why this matters:** Synchronous blocking endpoints that await batch operations are conversion killers — they freeze the UI with no feedback. See #140, #145, #146 for real examples in this codebase.

8. **Plan for React Strict Mode and Null Responses**:
   - React dev mode double-mounts components. Any `useEffect` cleanup that aborts an `AbortController` will kill in-flight fire-and-forget requests on the second mount. Plan: don't pass AbortSignal to POST requests that return immediately.
   - NestJS controllers that return `null` produce empty HTTP bodies, not JSON `null`. The client's `res.json()` will throw. Plan: return `?? {}` from controllers and check for empty objects on the client.
   - Polling loops must continue retrying when the status endpoint returns null (transient race at startup). Never exit the poll loop on null — only on terminal states (completed, failed) or explicit cancellation.

## Success Criteria Guidelines

**Always separate success criteria into two categories:**

1. **Automated Verification** (can be run by execution agents):
   - Commands that can be run to verify (test runners, linters, type checkers)
   - Specific files that should exist
   - Automated test suites

2. **Manual Verification** (requires human testing):
   - Application behavior when features are exercised
   - Edge cases that are hard to automate
   - User-facing flows and interactions

## Sub-task Spawning Best Practices

When spawning research sub-tasks:

1. **Spawn multiple tasks in parallel** for efficiency
2. **Each task should be focused** on a specific area
3. **Provide detailed instructions** including:
   - Exactly what to search for
   - Which directories to focus on
   - What information to extract
4. **Request specific file:line references** in responses
5. **Wait for all tasks to complete** before synthesizing
6. **Verify sub-task results** against the actual codebase
