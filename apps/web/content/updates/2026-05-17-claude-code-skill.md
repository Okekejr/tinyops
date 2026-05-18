---
title: "Claude Code skill for managing TinyOps rules"
slug: claude-code-skill
date: 2026-05-17
category: feature
summary: "Manage automation rules conversationally with /tinyops in Claude Code — create rules from plain English, debug failures, and operate your rules without leaving the terminal."
highlight: true
featureUrl: /settings?tab=api
image: null
---

You can now manage TinyOps automation rules directly from Claude Code using the `/tinyops` skill. Describe what you want in plain English and the skill generates, validates, and deploys rules for you — no YAML syntax required.

- **Create rules conversationally** — "alert #engineering when a PR is open for 7+ days" becomes a working rule in seconds
- **Debug failures** — say "why didn't my rule fire?" and get a narrative diagnosis with specific fix instructions
- **Discover capabilities** — ask "what can I automate with GitHub?" to explore available checks and actions
- **Manage rules** — list, edit, promote, pause, and delete rules without opening the dashboard

Rules are always created in Watch mode first so you can verify they work before going Live. The skill works with the TinyOps MCP server — set up your API key in Settings to get started.
