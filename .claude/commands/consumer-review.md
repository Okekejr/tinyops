---
description: "Consumer Advocate Review — review any plan, feature, or implementation through the eyes of a real user. Catches developer blind spots, missing UX flows, adoption blockers, and everything the plan forgot to think about from the consumer side."
allowed-tools: Read, Grep, Glob, Bash, WebFetch, Agent
---

Please load and follow the consumer-advocate skill located at `.claude/skills/consumer-advocate/SKILL.md`.

Read the full reference guide at `.claude/skills/consumer-advocate/references/consumer-advocate-guide.md` before responding.

Then determine the appropriate review mode based on the user's input:

1. **Full Consumer Review** — if they share a plan, feature spec, or point to implementation work. Apply all 10 consumer lenses.
2. **Plan Gap Analysis** — if they want to know what the plan is MISSING from the consumer perspective.
3. **Quick Consumer Check** — if they want a fast gut-check ("could a real user do this?").
4. **Integration Onboarding Review** — if they're adding a third-party integration and want the setup UX reviewed.

## How to Execute

1. Read the entire plan/feature/code being reviewed
2. Forget you're a developer — think ONLY as a consumer
3. Walk every user journey: happy path, confused path, error path, return path
4. For every feature, check: can the user discover it, understand it, use it, know it worked, recover if it didn't, and come back to it later?
5. Flag every place the plan describes WHAT to build but not HOW the user experiences it
6. Check for missing flows: empty states, loading states, error states, success confirmations, undo, help text
7. Check that every piece of required setup has guidance a non-technical user could follow
8. Verify the plan considers the full CRUD lifecycle, not just creation
9. Rate every finding by severity (Plan Gap → Blocker → High Friction → Moderate Friction → Polish)
10. Every recommendation must be specific and implementable — never vague

Think like three personas simultaneously: the first-timer who doesn't know the jargon, the busy decision-maker with 5 minutes, and the returning user who forgot how things work.

$ARGUMENTS