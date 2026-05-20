---
title: "Dashboard data reliability improvements"
slug: dashboard-data-reliability
date: 2026-05-20
category: fix
summary: "Fixed stale integration health data, localStorage crashes in private browsing, and keyboard shortcut issues in settings pages."
highlight: false
featureUrl: /dashboard
image: null
---

Your dashboard now stays fresh and reliable across all browsing environments.

- **Integration health auto-refreshes** every 30 seconds with a visual indicator, so you always see current connectivity status without manual page reloads
- **Safari private browsing** no longer causes crashes when viewing recent activity or toggling PR Health filters
- **Keyboard shortcuts (Cmd+S)** in settings pages now fire exactly once, fixing an issue where rapid editing could trigger duplicate saves
- **Analytics polling** now pauses when the tab is hidden, saving battery and bandwidth on laptops and mobile devices
- **Transfer Ownership** button shows a proper loading state instead of appearing broken while organization data loads
