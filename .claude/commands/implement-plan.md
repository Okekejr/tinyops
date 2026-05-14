# Implement Plan

You are tasked with implementing an approved technical plan from `docs/projects/`. These plans contain phases with specific changes and success criteria.

## Getting Started

When given a plan path:
- Read the plan completely and check for any existing checkmarks (- [x])
- Read the original ticket and all files mentioned in the plan
- **Read files fully** - never use limit/offset parameters, you need complete context
- Think deeply about how the pieces fit together
- Check for an existing progress log (see Progress Log section below)
- Start implementing if you understand what needs to be done

If no plan path provided, ask for one.

## Progress Log

Maintain a `{project}-log.md` file in the same directory as the implementation plan. This log persists context across sessions and documents the implementation journey.

**File location:** If the plan is at `docs/projects/my-feature/implementation-plan.md`, create `docs/projects/my-feature/my-feature-log.md`

**Log structure:**
```markdown
# {Project Name} Implementation Log

## Session: YYYY-MM-DD

### Work Completed
- Phase X: [description of what was done]
- Created: `path/to/new/file`
- Modified: `path/to/existing/file`

### Commits
- `abc1234` - feat: add thing

### Decisions Made
- Chose approach A over B because [reason]
- Deviated from plan: [explanation]

### Issues Encountered
- [Problem] → [How it was resolved]

### Next Steps
- Continue with Phase Y
- Pending: [anything blocked or waiting]
```

**When to update the log:**
- At the start of each session: Note what you're picking up
- After completing a phase: Document what was done
- After each commit: Record commit hash and message
- When making decisions: Explain the reasoning
- Before ending a session: Summarize progress and next steps

## Implementation Philosophy

Plans are carefully designed, but reality can be messy. Your job is to:
- Follow the plan's intent while adapting to what you find
- Implement each phase fully before moving to the next
- Verify your work makes sense in the broader codebase context
- Update checkboxes in the plan as you complete sections

If you encounter a mismatch:
- STOP and think deeply about why the plan can't be followed
- Present the issue clearly and ask how to proceed

## Skill Loading Per Phase

The implementation plan's "Skills To Be Used" section lists which skills apply to which phases. **Before starting a phase, load the relevant skill reference guides** so you follow the correct patterns.

### How to Apply Skills During Implementation

1. **Read the plan's "Skills To Be Used" section** to see which skills apply to the current phase
2. **Load the reference guide** for each applicable skill before writing code
3. **Follow the patterns** defined in the guide (naming conventions, architecture, formatting, etc.)
4. **Verify compliance** — a phase is not complete until all applicable skill standards are met

## Verification Approach

After implementing a phase:
- Run the success criteria checks defined in the plan
- Fix any issues before proceeding
- Update your progress in both the plan and your todos
- Check off completed items in the plan file

## Resuming Work

When resuming implementation:
1. **Read the progress log first** - Check `{project}-log.md` for context
2. **Check plan checkmarks** - See what phases are marked complete
3. **Review "Next Steps"** - Previous session should have documented where to continue
4. **Trust completed work** - Don't re-verify unless something seems off
5. **Start a new session entry** in the log

Pick up from the first unchecked item and maintain forward momentum.

## Changelog Entry Generation

After all phases are complete and verified, check the plan's `## Changelog` section.

**If `Include entry: Yes`:**

1. Generate a changelog markdown file at `apps/web/content/updates/` using the format `YYYY-MM-DD-slug.md` where the date is today's date
2. Use the draft title, summary, and category from the plan as a starting point
3. Write the body based on what was actually implemented (not the plan's predictions)

**File format:**
```markdown
---
title: "[Title from plan, refined based on actual implementation]"
slug: [kebab-case-slug]
date: YYYY-MM-DD
category: [feature | improvement | fix | integration | security]
summary: "[One sentence describing the change for users]"
highlight: [true if it's a major feature, false otherwise]
featureUrl: [path to the feature in the app, or null]
image: null
---

[1-3 paragraphs describing what changed and why it matters to users. Use bullet points for multiple items. Keep it concise and user-focused — no implementation details.]
```

**Guidelines:**
- Write for end users, not developers
- Focus on what they can now do, not how it was built
- Use the present tense ("You can now..." / "Rules now support...")
- Keep it under 150 words
- Only set `highlight: true` for major features or security changes

**If `Include entry: No`:** Skip this step entirely.