---
description: "UX Strategist Review — audit screens, solve UX problems, recommend patterns from top apps"
allowed-tools: Read, Grep, Glob, Bash, WebFetch, Agent
---

Please load and follow the ux-strategist skill located at `.claude/skills/ux-strategist/SKILL.md`.

Read the full reference guide at `.claude/skills/ux-strategist/references/ux-strategist-guide.md` before responding.

Then determine the appropriate review mode based on the user's input:

1. **Screen Audit** — if they share a screenshot, wireframe, or describe a specific screen
2. **Flow Audit** — if they describe a multi-step user journey
3. **Pattern Recommendation** — if they ask "should I use X or Y?" or "what's the best way to show Z?"
4. **UX Problem Solving** — if they describe a problem (drop-off, confusion, low conversion)
5. **Design System Review** — if they ask about components, consistency, or reusable UI elements

Apply the review mode following the output format specified in the guide. Always reference real apps by name, consider mobile-first for your target users, and always give specific, implementable recommendations.

Use the ux-strategist agent (subagent_type: ux-strategist) for deep research when needed.

$ARGUMENTS