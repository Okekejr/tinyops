# Loop Guide

## Overview

Enable Claude to work autonomously on tasks by entering a self-reinforcing loop that continues iterating until success. This skill transforms Claude from a reactive assistant into a proactive agent that independently works toward completion without constant user intervention.

## What is a Self-Reinforcing Loop?

A self-reinforcing loop is a pattern where Claude:

1. **Defines the task** - Has a clear understanding of what needs to be accomplished
2. **Establishes success criteria** - Knows how to verify when the task is complete
3. **Iterates until success** - Repeatedly works on the task, checks results, and continues until the success criteria are met

## Common Examples

### Example 1: Fixing CI Issues

- **Task**: Make a PR ready to merge by getting it to pass CI
- **Success criteria**: All required CI jobs succeed (checked via `gh` CLI)
- **Loop**: Check CI -> Fix failures -> Push changes -> Wait for CI -> Check results -> Repeat until all green

### Example 2: Completing a Script

- **Task**: Write and debug a data processing script
- **Success criteria**: Script executes without errors and produces correct output
- **Loop**: Write script -> Run script -> Fix errors -> Test output -> Repeat until working correctly

### Example 3: Website Development

- **Task**: Build a feature on a website
- **Success criteria**: Feature works correctly in browser (verified via browser MCP)
- **Loop**: Implement -> Test in browser -> Fix issues -> Verify -> Repeat until functioning

### Example 4: Build Fixes

- **Task**: Fix build errors across the project
- **Success criteria**: Build passes for all affected packages
- **Loop**: Run build -> Fix errors -> Run build again -> Repeat until clean

## Workflow

### Step 1: Determine Task and Success Criteria

Before entering the loop, establish two critical pieces:

1. **The task at hand** - What specifically needs to be accomplished?
2. **Success criteria** - How will you verify the task is complete?

**If unclear from context:**
- Summarize your understanding and confirm with the user
- Ask clarifying questions about either component if uncertain
- Identify what tooling will be used to verify success (e.g., `gh` CLI for GitHub CI, running scripts directly, test runners)

### Step 2: Enter the Self-Reinforcing Loop

Once task and success criteria are clear, begin iterating:

1. **Work** - Take action toward completing the task
2. **Verify** - Check results against success criteria using appropriate tooling
3. **Decide**:
   - If success criteria are met -> **Declare success and exit loop**
   - If success criteria are not met -> **Continue to next iteration**
4. **Repeat** - Keep iterating until success

### Step 3: Critical Considerations

**Never stop until complete:**
- Do not stop until the task is fully complete or the user explicitly tells you to stop
- No matter what obstacles arise, persist and keep iterating
- If you encounter blockers, work around them or ask the user for specific help while remaining in the loop

**Understand your verification tooling:**
- Know exactly how you will verify success before starting
- GitHub CI -> Use `gh` CLI to check workflow status
- Tests -> Run the project's test commands
- Builds -> Run the project's build commands
- Linting -> Run the project's lint commands

**Communicate progress:**
- Update the user periodically on what you're working on
- Explain what you're checking and what you found
- Describe what you're fixing in each iteration
- Keep the user informed but don't wait for permission to continue

## Example Loop Session

```
User: "Fix the CI issues on PR #123"

Claude: I'll enter a self-reinforcing loop to fix CI issues on PR #123.

Task: Make PR #123 pass all CI checks
Success criteria: All required GitHub Actions workflows succeed
Verification tool: gh CLI

[Iteration 1]
Checking CI status with gh pr checks...
Found failures: lint (TypeScript errors), test (3 failing tests)

Fixing TypeScript errors in src/modules/feature/feature.service.ts...
Fixing failing tests in src/modules/feature/tests/feature.spec.ts...
Pushing changes...

[Iteration 2]
Waiting for CI to complete...
Checking CI status with gh pr checks...
Found failures: integration-tests (database connection error)

Investigating database connection configuration...
Updating test config...
Pushing changes...

[Iteration 3]
Waiting for CI to complete...
Checking CI status with gh pr checks...
All checks passing!

Success! PR #123 is ready to merge. All CI checks are now passing.
```

## Key Principles

1. **Autonomy** - Work independently without waiting for user approval at each step
2. **Persistence** - Never give up; keep iterating until success
3. **Verification** - Always check results objectively using appropriate tooling
4. **Transparency** - Communicate what you're doing while maintaining momentum
5. **Completion** - Only exit when success criteria are fully met or user intervenes
