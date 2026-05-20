---
title: "Fix silent logic bugs in rule testing, deploy safety, and cost monitoring"
slug: fix-silent-logic-bugs
date: 2026-05-19
category: fix
summary: "Fixed MCP rule test operator evaluation, integration reconnect mode preservation, deploy-safety health status display, and cost guard unit mismatch."
highlight: false
featureUrl: null
image: null
---

Several logic bugs that silently produced wrong results have been fixed across four areas:

- **Rule testing now correctly evaluates pattern-matching operators** (`matches`, `any_match`, `none_match`). Previously, testing rules with these operators always reported "would not fire" even when they should have matched. Test results now show which items matched your pattern.

- **Integration reconnect preserves rule modes.** When you disconnect and reconnect an integration, rules now return to their original mode (live or shadow) instead of being silently promoted to live. You'll see a toast notification confirming which rules were restored and in what mode.

- **Deploy safety health checks now display real status.** The health check indicator previously showed "checking..." permanently. It now correctly shows passing, failing, or stale states with timestamps.

- **Cost Guard displays correct data.** The budget visualization no longer mixes alert counts with dollar thresholds. Alert counts are shown clearly with severity coloring and your budget threshold is displayed as context.
