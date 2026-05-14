---
title: "Dashboard reliability & connection awareness"
slug: dashboard-reliability-connection-awareness
date: 2026-05-14
category: fix
summary: "Your dashboard now stays fast even after hours of use, with a new status bar that shows when data is refreshing."
highlight: false
featureUrl: null
image: null
---

Your dashboard is now significantly more reliable during long sessions. We fixed multiple issues where background polling could accumulate over time, causing sluggishness and stale data.

**What changed:**

- Bulk policy actions are now protected against double-clicks and race conditions, with clear "Processing..." feedback and a working Undo option
- The activity feed stops polling after repeated failures instead of hammering a broken connection, and auto-recovers when connectivity returns
- A new ambient status bar at the top of the dashboard briefly lights up during background refreshes, turning amber if connectivity is unstable
- Per-widget staleness indicators appear when specific data sections can't refresh, with a one-click Refresh button
- Returning to a pinned tab after a long absence now triggers an immediate data refresh instead of waiting for the next polling cycle
- Timer and interval cleanup across PR Health, Deploy Safety, Rules, and Webhook pages prevents memory leaks in long-running sessions
