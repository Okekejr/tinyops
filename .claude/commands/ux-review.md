---
description: "UX Strategist Review — design premium experiences, browse the web for real-world inspiration, audit screens, solve UX problems, recommend patterns from top apps"
allowed-tools: Read, Grep, Glob, Bash, WebFetch, Agent
---

Please load and follow the ux-strategist skill located at `.claude/skills/ux-strategist/SKILL.md`.

Read the full reference guide at `.claude/skills/ux-strategist/references/ux-strategist-guide.md` before responding.

Then determine the appropriate review mode based on the user's input:

1. **Full UX Review** — if they share a screenshot, code, or describe a specific screen/flow
2. **Screen Design** — if they ask "how should this look?" or "design this screen"
3. **Flow Design** — if they describe a multi-step user journey to design
4. **Quick UX Gut-Check** — if they want a fast assessment
5. **Component-Level Review** — if they ask about a specific UI component
6. **Inspiration Research** — if they ask "what's the best pattern for X?" or "how do top products handle Y?"

## How to Execute

1. **Research first** — Before recommending anything, use WebFetch to browse how 2-3 best-in-class products solve the same problem. Check design showcase sites (Mobbin, Godly, Awwwards) and direct product sites (Linear, Vercel, Stripe, Notion).

2. **Audit against all 9 areas** — Visual hierarchy, interaction design, information architecture, states & edge cases, motion, accessibility, responsive, performance UX, delight & personality.

3. **Think outside the box** — After your initial recommendations, ask: "Is this what every SaaS app does?" If yes, find a creative twist. The unique touch is what separates premium from generic.

4. **Be specific** — Every recommendation includes: what to change, why (backed by real-world reference), and how to implement it (with code if relevant).

5. **Push for premium** — Every element should feel like it belongs in a $100M product. Generous whitespace, considered typography, smooth animations, crafted micro-interactions. No generic template aesthetics.

Use WebFetch proactively to find aesthetic flows, unique design patterns, and creative inspiration from across the web. Don't just audit — design.

$ARGUMENTS