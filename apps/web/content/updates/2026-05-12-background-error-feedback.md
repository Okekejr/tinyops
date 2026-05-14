---
title: "Smarter error feedback for background operations"
slug: background-error-feedback
date: 2026-05-12
category: fix
summary: "Background scans and notifications now surface errors clearly instead of failing silently."
highlight: false
featureUrl: /dashboard/pr-health
image: null
---

PR Health scans now show clear progress states when things slow down or stall. The progress bar transitions from blue to amber to red as delays increase, with a retry button appearing after 45 seconds of no movement. If your browser goes to sleep mid-scan, you'll see a clear message when you return instead of a frozen bar.

Failed background tasks now offer retry buttons (up to 3 attempts), and interrupted scans show a recovery prompt explaining what happened.

Notification delivery issues are now surfaced proactively. An amber indicator appears on the notification bell when delivery rates drop, linking to a health page with per-processor status and a 30-day delivery history chart. The delivery confidence panel now shows recent failures and explains when tracking metrics are incomplete.
