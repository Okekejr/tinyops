## AI Context Summary

**Purpose**: Standard development workflow for all feature implementation
**Use When**: Starting any new feature, fix, or implementation task
**Key Components**: 7-phase pipeline from branch creation through shipping
**Critical Dependencies**: quality-rules.md, audit-baseline.md, all review/audit skills

---

# Development Workflow

This is the standard process for implementing any feature or fix. Follow it exactly.

---

## Phase 1: Setup

- Create a fresh branch from main for the issue (e.g., `feature/issue-{number}`)
- Do NOT commit or push anything without explicit user instruction

---

## Phase 2: Research & Strategy (run in parallel)

Run these three in parallel on the issue:

1. **/business-review** — Is this worth building? Priorities, tradeoffs, ROI
2. **/ux-review** — Browse the web for inspiration (Blaze, Linear, etc.), recommend patterns, design screens/flows
3. **/consumer-review** — From the user's perspective, what does this feature need to actually be usable?

Wait for all three to complete before proceeding.

---

## Phase 3: Plan

- Do NOT commit or push anything without explicit user instruction
- **/create-plan** — Create a detailed implementation plan incorporating ALL findings from Phase 2 reviews
  - Do not defer anything in the plan — implement everything
  - Anything out of scope: create GitHub issues (check existing issues first to avoid duplicates, merge or edit similar ones, label deferred items with `deferred`)
  - **REQUIRED**: Include a "Quality Rules Compliance" section confirming each relevant rule from `docs/context/quality-rules.md` is satisfied

---

## Phase 4: Review Pipeline (loop until clean)

### Plan Review Loop

1. **/senior-review** on the plan
2. **/consumer-review** on the plan
3. **/ux-review** on the plan
4. **/validate-review** on the plan
5. Update the plan to address ALL findings one by one (process sequentially to avoid API errors)
   - Leave nothing: zero blockers, zero high, zero medium, zero low
6. Loop back to step 1 until no blockers or high-severity findings remain

### Plan Audit

- **/audit-codebase** on the implementation plan
  - Read `docs/context/quality-rules.md` — verify plan doesn't introduce any QR violations
  - Read `docs/context/audit-baseline.md` — verify plan fixes tracked issues correctly (if relevant)
  - Ensure the plan doesn't produce new bugs and actually fixes the target issue
- Update the plan with any findings from the audit
- Re-run review loop if audit found blockers

---

## Phase 5: Build

- **/implement-plan** — Execute the approved plan

---

## Phase 6: Post-Implementation Review

### Code Reviews
- **/senior-review** on the code (code review mode)
- **/consumer-review** on the implementation — does the built thing match what the plan promised from the user's perspective?

### Implementation Audit
- **/audit-codebase** on the implementation
  - Read `docs/context/quality-rules.md` — verify no QR violations introduced
  - Read `docs/context/audit-baseline.md` — skip known tracked issues, only flag NEW problems
  - Ensure it doesn't produce new bugs and actually fixes the issue correctly
  - Create GitHub issues for ALL findings (batch into logical groups if needed)

### Fix Build Issues
- Resolve any TypeScript or build errors, even if not from our code

### Endpoint Verification (if new endpoints were created)
- Query all new endpoints and verify they return correctly
- Test with missing/null data — verify all edge cases are handled
- Start the app locally and confirm everything runs properly

### Database
- Write migration files if needed (use `drizzle-kit generate`, never `push`)

### Tests
- Run the full test suite
- Add tests for new code if the plan specified them

### QA Checklist
- Generate a QA checklist of all things to test locally to confirm the implementation works perfectly

---

## Phase 7: Ship

- Kill/cleanup any terminals started during this work
- Run any DB migrations from this implementation
- Commit and push to the remote branch
- Create a PR to main:
  - Add assignee: `Okekejr`
  - Tag the relevant issue
  - Ensure merging the PR will close the issue (use `Closes #N` in PR body)

---

## Post-Ship (after merge)

- Update `docs/context/audit-baseline.md`:
  - Move fixed issues from "Tracked Issues" to "Resolved" with commit hash
  - Update "Last Clean Commit" if all tracked issues in scope are resolved
- If the fix introduced a reusable quality pattern, add it to `docs/context/quality-rules.md`

---

## Rules That Apply at All Times

1. **Never commit or push** without explicit user instruction
2. **Never defer** implementation items in the plan — build everything or create issues for out-of-scope items
3. **Quality rules compliance** is mandatory in every plan
4. **Audit baseline** must be read before every audit to prevent re-reporting
5. **All audit findings get GitHub issues** — batch into logical groups, but track everything
6. **Process findings one at a time** to avoid connection issues in long review loops
