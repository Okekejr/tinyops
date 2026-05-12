---
title: "Fixed silent notification drops under sustained load"
slug: notification-delivery-reliability
date: 2026-05-12
category: fix
summary: "Notifications now always deliver when the deduplication cache is under pressure — accepting occasional duplicates over silent drops."
highlight: true
featureUrl: /health
image: null
---

Under sustained load with more than 10,000 unique notification keys, a bug in the suppression cache caused all new notifications to be silently blocked. Critical alerts for deploy failures, billing issues, and security events could be missed with no user-visible error.

Notifications now always deliver, even when the deduplication system is under pressure. A rate cap (3 per key per hour) prevents notification storms, and a second dedup layer at the email processor catches any duplicates that slip through.

You can now see notification delivery health directly in the System Health page. If deduplication ever enters degraded mode, a persistent toast alerts you in real time, and a success notification confirms when full operation is restored.
