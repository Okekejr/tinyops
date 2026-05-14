---
title: "Better error feedback across dashboard"
slug: better-error-indicators
date: 2026-05-13
category: improvement
summary: "Dashboard, approvals, billing, and schedules now show clear error indicators with retry options instead of silently failing."
highlight: false
featureUrl: null
image: null
---

When background data fails to load, you now see what happened and can fix it with one click.

- **Billing** shows a warning when usage verification fails, with a retry button that confirms recovery
- **Schedules** displays a staleness banner after 5 minutes of unchanged data, so you know if freeze window status may be outdated
- **Notifications** shows digest delivery errors regardless of your notification count, not just in the empty state
- **Approvals** warns you when the team directory can't load, so you never approve a request from an unidentified requester
- **Dashboard activity** shows rule IDs with a click-to-retry chip when rule names fail to load
- **Sidebar** auto-retries loading your organization profile on the next page navigation
